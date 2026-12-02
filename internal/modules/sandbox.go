package modules

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"runtime"
	"strings"
	"sync"
	"time"

	"zuno/internal/security"
	"zuno/internal/sshcore"
)

const (
	SandboxNetworkName = "zuno-sandbox-net"
	SandboxVolumeName  = "zuno-sandbox-workspace"
	SandboxBaseImage   = "node:22-alpine"
)

// SandboxCLIInfo describes the containerized status of a single AI CLI tool.
type SandboxCLIInfo struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Package       string `json:"package"`
	Binary        string `json:"binary"`
	ContainerName string `json:"containerName"`
	Installed     bool   `json:"installed"`
	Running       bool   `json:"running"`
	Validated     bool   `json:"validated"`
	Version       string `json:"version,omitempty"`
}

// SandboxStatus describes Docker and AI CLI sandbox readiness on either VPS (SSH) or local Windows.
type SandboxStatus struct {
	Target          string           `json:"target"` // "vps" | "windows"
	Platform        string           `json:"platform"`
	DockerInstalled bool             `json:"dockerInstalled"`
	DockerRunning   bool             `json:"dockerRunning"`
	DockerVersion   string           `json:"dockerVersion,omitempty"`
	DesktopDetected bool             `json:"desktopDetected,omitempty"`
	SandboxExists   bool             `json:"sandboxExists"`
	NetworkReady    bool             `json:"networkReady"`
	VolumeReady     bool             `json:"volumeReady"`
	CLIs            []SandboxCLIInfo `json:"clis"`
	CheckedAt       string           `json:"checkedAt"`
}

// SandboxJob tracks an asynchronous installation or validation workflow with real-time logs.
type SandboxJob struct {
	ID        string   `json:"id"`
	Target    string   `json:"target"`
	Action    string   `json:"action"`
	CLI       string   `json:"cli,omitempty"`
	Status    string   `json:"status"` // "running" | "success" | "failed"
	Step      string   `json:"step"`
	Progress  int      `json:"progress"`
	Logs      []string `json:"logs"`
	Error     string   `json:"error,omitempty"`
	StartedAt string   `json:"startedAt"`
	EndedAt   string   `json:"endedAt,omitempty"`
}

type cliSpec struct {
	ID      string
	Name    string
	Package string
	Binary  string
}

var supportedCLIs = []cliSpec{
	{ID: "claude", Name: "Claude CLI", Package: "@anthropic-ai/claude-code", Binary: "claude"},
	{ID: "opencode", Name: "OpenCode CLI", Package: "opencode-ai", Binary: "opencode"},
	{ID: "gemini", Name: "Gemini CLI", Package: "@google/gemini-cli", Binary: "gemini"},
}

func getCLISpec(id string) (cliSpec, bool) {
	for _, c := range supportedCLIs {
		if c.ID == id {
			return c, true
		}
	}
	return cliSpec{}, false
}

// SandboxRunner executes commands either over SSH (VPS) or locally (Windows Docker).
type SandboxRunner interface {
	Target() string
	IsDemo() bool
	Run(ctx context.Context, cmd string) (sshcore.ExecResult, error)
}

type sshSandboxRunner struct {
	sess sshcore.Session
}

func (r *sshSandboxRunner) Target() string { return "vps" }
func (r *sshSandboxRunner) IsDemo() bool   { return r.sess.IsDemo() }
func (r *sshSandboxRunner) Run(ctx context.Context, cmd string) (sshcore.ExecResult, error) {
	return r.sess.Exec(ctx, cmd)
}

type windowsSandboxRunner struct{}

func (r *windowsSandboxRunner) Target() string { return "windows" }
func (r *windowsSandboxRunner) IsDemo() bool   { return false }
func (r *windowsSandboxRunner) Run(ctx context.Context, cmd string) (sshcore.ExecResult, error) {
	start := time.Now()
	var c *exec.Cmd
	if runtime.GOOS == "windows" {
		c = exec.CommandContext(ctx, "powershell", "-NoProfile", "-NonInteractive", "-Command", cmd)
	} else {
		c = exec.CommandContext(ctx, "sh", "-c", cmd)
	}
	var stdout, stderr bytes.Buffer
	c.Stdout = &stdout
	c.Stderr = &stderr
	err := c.Run()
	exitCode := 0
	if err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			exitCode = ee.ExitCode()
		} else {
			exitCode = 1
		}
	}
	return sshcore.ExecResult{
		Stdout:     stdout.String(),
		Stderr:     stderr.String(),
		ExitCode:   exitCode,
		DurationMs: time.Since(start).Milliseconds(),
	}, err
}

// NewWindowsSandboxRunner returns a runner targeting local Windows Docker Desktop/Engine.
func NewWindowsSandboxRunner() SandboxRunner {
	return &windowsSandboxRunner{}
}

// NewVPSSandboxRunner returns a runner targeting a remote Linux VPS over SSH.
func NewVPSSandboxRunner(sess sshcore.Session) SandboxRunner {
	return &sshSandboxRunner{sess: sess}
}

// GetSandboxStatus inspects Docker, the Zuno sandbox network/volume, and AI CLI containers.
func GetSandboxStatus(ctx context.Context, runner SandboxRunner) (SandboxStatus, error) {
	st := SandboxStatus{
		Target:    runner.Target(),
		Platform:  runtime.GOOS,
		CheckedAt: time.Now().UTC().Format(time.RFC3339),
	}

	if runner.Target() == "vps" {
		st.Platform = "linux"
		cmd := `ZUNO_SANDBOX_STATUS=1; command -v docker >/dev/null 2>&1 && echo "DOCKER_BIN=1" || echo "DOCKER_BIN=0"; docker version --format '{{.Server.Version}}' 2>/dev/null | head -n1 | sed 's/^/DOCKER_VER=/'; docker info >/dev/null 2>&1 && echo "DOCKER_RUN=1" || echo "DOCKER_RUN=0"; docker network inspect zuno-sandbox-net >/dev/null 2>&1 && echo "NET_OK=1" || echo "NET_OK=0"; docker volume inspect zuno-sandbox-workspace >/dev/null 2>&1 && echo "VOL_OK=1" || echo "VOL_OK=0"; for c in zuno-cli-claude zuno-cli-opencode zuno-cli-gemini; do status=$(docker inspect -f '{{.State.Running}}' "$c" 2>/dev/null || echo "missing"); echo "CLI_${c}=${status}"; done`
		if runner.IsDemo() {
			cmd = "ZUNO_SANDBOX_STATUS"
		}
		res, err := runner.Run(ctx, cmd)
		if err != nil && res.Stdout == "" {
			return st, err
		}
		parseStatusLines(&st, res.Stdout)
	} else {
		// Windows Docker Desktop / Engine detection
		cmd := `
$hasBin = [bool](Get-Command docker -ErrorAction SilentlyContinue)
Write-Output ("DOCKER_BIN=" + $(if ($hasBin) { "1" } else { "0" }))
$desktop = (Test-Path "C:\Program Files\Docker\Docker\Docker Desktop.exe") -or [bool](Get-Process "Docker Desktop" -ErrorAction SilentlyContinue)
Write-Output ("DESKTOP=" + $(if ($desktop) { "1" } else { "0" }))
if ($hasBin) {
  $ver = (docker version --format '{{.Server.Version}}' 2>$null | Select-Object -First 1)
  Write-Output ("DOCKER_VER=" + $ver)
  docker info *> $null
  Write-Output ("DOCKER_RUN=" + $(if ($LASTEXITCODE -eq 0) { "1" } else { "0" }))
  docker network inspect zuno-sandbox-net *> $null
  Write-Output ("NET_OK=" + $(if ($LASTEXITCODE -eq 0) { "1" } else { "0" }))
  docker volume inspect zuno-sandbox-workspace *> $null
  Write-Output ("VOL_OK=" + $(if ($LASTEXITCODE -eq 0) { "1" } else { "0" }))
  foreach ($c in @("zuno-cli-claude", "zuno-cli-opencode", "zuno-cli-gemini")) {
    $cst = (docker inspect -f '{{.State.Running}}' $c 2>$null)
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($cst)) { $cst = "missing" }
    Write-Output ("CLI_" + $c + "=" + $cst.Trim())
  }
}
`
		res, _ := runner.Run(ctx, cmd)
		parseStatusLines(&st, res.Stdout)
	}

	st.SandboxExists = st.DockerInstalled && st.DockerRunning && st.NetworkReady && st.VolumeReady
	return st, nil
}

func parseStatusLines(st *SandboxStatus, stdout string) {
	cliStates := make(map[string]string)
	for _, raw := range strings.Split(stdout, "\n") {
		line := strings.TrimSpace(raw)
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		switch k {
		case "DOCKER_BIN":
			st.DockerInstalled = v == "1"
		case "DOCKER_RUN":
			st.DockerRunning = v == "1"
		case "DOCKER_VER":
			st.DockerVersion = strings.TrimSpace(v)
		case "DESKTOP":
			st.DesktopDetected = v == "1"
		case "NET_OK":
			st.NetworkReady = v == "1"
		case "VOL_OK":
			st.VolumeReady = v == "1"
		default:
			if strings.HasPrefix(k, "CLI_") {
				name := strings.TrimPrefix(k, "CLI_")
				cliStates[name] = strings.TrimSpace(v)
			}
		}
	}

	st.CLIs = make([]SandboxCLIInfo, 0, len(supportedCLIs))
	for _, spec := range supportedCLIs {
		cName := "zuno-cli-" + spec.ID
		state := cliStates[cName]
		installed := state != "" && state != "missing"
		running := state == "true"
		st.CLIs = append(st.CLIs, SandboxCLIInfo{
			ID:            spec.ID,
			Name:          spec.Name,
			Package:       spec.Package,
			Binary:        spec.Binary,
			ContainerName: cName,
			Installed:     installed,
			Running:       running,
			Validated:     installed && running,
		})
	}
}

// SandboxJobManager coordinates background sandbox setup & CLI installation jobs.
type SandboxJobManager struct {
	mu   sync.RWMutex
	jobs map[string]*SandboxJob
	seq  int64
}

// NewSandboxJobManager creates a new SandboxJobManager.
func NewSandboxJobManager() *SandboxJobManager {
	return &SandboxJobManager{jobs: make(map[string]*SandboxJob)}
}

// Get returns a snapshot of a job by ID.
func (m *SandboxJobManager) Get(id string) (SandboxJob, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	j, ok := m.jobs[id]
	if !ok {
		return SandboxJob{}, false
	}
	cp := *j
	cp.Logs = append([]string(nil), j.Logs...)
	return cp, true
}

func (m *SandboxJobManager) appendLog(id, step string, progress int, line string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	j, ok := m.jobs[id]
	if !ok {
		return
	}
	if step != "" {
		j.Step = step
	}
	if progress >= 0 {
		j.Progress = progress
	}
	ts := time.Now().UTC().Format("15:04:05")
	j.Logs = append(j.Logs, fmt.Sprintf("[%s] %s", ts, line))
}

func (m *SandboxJobManager) finish(id string, err error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	j, ok := m.jobs[id]
	if !ok {
		return
	}
	j.EndedAt = time.Now().UTC().Format(time.RFC3339)
	if err != nil {
		j.Status = "failed"
		j.Error = err.Error()
		j.Logs = append(j.Logs, fmt.Sprintf("[%s] ERROR: %s", time.Now().UTC().Format("15:04:05"), err.Error()))
		return
	}
	j.Status = "success"
	j.Progress = 100
}

// StartJob launches an asynchronous sandbox setup, CLI installation, validation, or removal job.
func (m *SandboxJobManager) StartJob(runner SandboxRunner, action, cliID string) (SandboxJob, error) {
	switch action {
	case "setup_sandbox":
	case "install_cli", "validate_cli", "remove_cli":
		if _, ok := getCLISpec(cliID); !ok {
			return SandboxJob{}, errors.New("invalid CLI: allowed claude, opencode, gemini")
		}
	default:
		return SandboxJob{}, errors.New("invalid action: allowed setup_sandbox, install_cli, validate_cli, remove_cli")
	}

	m.mu.Lock()
	m.seq++
	id := fmt.Sprintf("sbx-%d-%d", time.Now().Unix(), m.seq)
	job := &SandboxJob{
		ID:        id,
		Target:    runner.Target(),
		Action:    action,
		CLI:       cliID,
		Status:    "running",
		Step:      "Initializing",
		Progress:  5,
		Logs:      []string{fmt.Sprintf("[%s] Starting %s on %s target...", time.Now().UTC().Format("15:04:05"), action, runner.Target())},
		StartedAt: time.Now().UTC().Format(time.RFC3339),
	}
	m.jobs[id] = job
	cp := *job
	cp.Logs = append([]string(nil), job.Logs...)
	m.mu.Unlock()

	go m.runJob(id, runner, action, cliID)
	return cp, nil
}

func (m *SandboxJobManager) runJob(id string, runner SandboxRunner, action, cliID string) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()

	var err error
	switch action {
	case "setup_sandbox":
		err = m.runSetupSandbox(ctx, id, runner)
	case "install_cli":
		err = m.runInstallCLI(ctx, id, runner, cliID)
	case "validate_cli":
		err = m.runValidateCLI(ctx, id, runner, cliID)
	case "remove_cli":
		err = m.runRemoveCLI(ctx, id, runner, cliID)
	}
	m.finish(id, err)
}

func (m *SandboxJobManager) runSetupSandbox(ctx context.Context, id string, runner SandboxRunner) error {
	m.appendLog(id, "Checking Docker", 15, "Checking Docker installation and daemon status...")
	st, err := GetSandboxStatus(ctx, runner)
	if err != nil {
		return fmt.Errorf("check status: %w", err)
	}

	if runner.Target() == "vps" {
		if !st.DockerInstalled {
			m.appendLog(id, "Installing Docker", 30, "Docker not found. Installing Docker Engine on VPS...")
			installCmd := "ZUNO_SANDBOX_INSTALL_DOCKER"
			if !runner.IsDemo() {
				installCmd = `(curl -fsSL https://get.docker.com | sh) || (apt-get update && apt-get install -y docker.io)`
			}
			res, err := runner.Run(ctx, installCmd)
			if err != nil || res.ExitCode != 0 {
				return fmt.Errorf("docker installation failed: %s %v", strings.TrimSpace(res.Stderr), err)
			}
			m.appendLog(id, "Starting Docker", 45, "Docker installed. Enabling and starting docker service...")
		}
		if !st.DockerRunning {
			startCmd := "ZUNO_SANDBOX_START_DOCKER"
			if !runner.IsDemo() {
				startCmd = `systemctl enable --now docker 2>/dev/null || service docker start`
			}
			res, err := runner.Run(ctx, startCmd)
			if err != nil || res.ExitCode != 0 {
				return fmt.Errorf("failed to start docker service: %s %v", strings.TrimSpace(res.Stderr), err)
			}
		}
	} else {
		// Windows Docker
		if !st.DockerInstalled {
			return errors.New("Docker CLI not found on Windows. Install Docker Desktop (winget install Docker.DockerDesktop) and retry")
		}
		if !st.DockerRunning {
			m.appendLog(id, "Starting Docker Desktop", 35, "Attempting to start Docker Desktop on Windows...")
			_, _ = runner.Run(ctx, `if (Test-Path "C:\Program Files\Docker\Docker\Docker Desktop.exe") { Start-Process "C:\Program Files\Docker\Docker\Docker Desktop.exe" }`)
			return errors.New("Docker daemon is not running yet. Please wait for Docker Desktop to finish starting and click Retry")
		}
	}

	m.appendLog(id, "Validating Docker", 60, "Validating Docker daemon...")
	if !runner.IsDemo() {
		res, err := runner.Run(ctx, "docker info >/dev/null 2>&1")
		if err != nil || res.ExitCode != 0 {
			return errors.New("Docker daemon validation failed")
		}
	}

	m.appendLog(id, "Configuring Sandbox", 75, fmt.Sprintf("Creating sandbox network (%s) and workspace volume (%s)...", SandboxNetworkName, SandboxVolumeName))
	setupCmd := fmt.Sprintf(
		"docker network inspect %s >/dev/null 2>&1 || docker network create %s; docker volume inspect %s >/dev/null 2>&1 || docker volume create %s; docker pull %s",
		SandboxNetworkName, SandboxNetworkName, SandboxVolumeName, SandboxVolumeName, SandboxBaseImage,
	)
	if runner.Target() == "windows" {
		setupCmd = fmt.Sprintf(
			"docker network inspect %s *> $null; if ($LASTEXITCODE -ne 0) { docker network create %s }; docker volume inspect %s *> $null; if ($LASTEXITCODE -ne 0) { docker volume create %s }; docker pull %s",
			SandboxNetworkName, SandboxNetworkName, SandboxVolumeName, SandboxVolumeName, SandboxBaseImage,
		)
	}
	if runner.IsDemo() {
		setupCmd = "ZUNO_SANDBOX_SETUP"
	}
	res, err := runner.Run(ctx, setupCmd)
	if err != nil || res.ExitCode != 0 {
		return fmt.Errorf("sandbox configuration failed: %s %v", strings.TrimSpace(res.Stderr), err)
	}

	m.appendLog(id, "Verifying Deployment", 95, "Verifying Docker Sandbox environment...")
	stAfter, err := GetSandboxStatus(ctx, runner)
	if err != nil || !stAfter.SandboxExists {
		return errors.New("Docker Sandbox verification failed after setup")
	}
	m.appendLog(id, "Complete", 100, "Docker Sandbox is installed, configured, and operational.")
	return nil
}

func (m *SandboxJobManager) runInstallCLI(ctx context.Context, id string, runner SandboxRunner, cliID string) error {
	spec, _ := getCLISpec(cliID)
	cName := "zuno-cli-" + spec.ID

	m.appendLog(id, "Pre-flight Check", 15, fmt.Sprintf("Checking Docker Sandbox and existing %s container...", spec.Name))
	st, err := GetSandboxStatus(ctx, runner)
	if err != nil {
		return err
	}
	if !st.SandboxExists {
		m.appendLog(id, "Setting up Sandbox", 25, "Docker Sandbox not initialized; setting up sandbox first...")
		if err := m.runSetupSandbox(ctx, id, runner); err != nil {
			return err
		}
	}

	for _, c := range st.CLIs {
		if c.ID == spec.ID && c.Installed && c.Running {
			m.appendLog(id, "Already Installed", 100, fmt.Sprintf("%s container (%s) is already installed and running.", spec.Name, cName))
			return nil
		}
	}

	m.appendLog(id, "Pulling Base Image", 40, fmt.Sprintf("Ensuring base image %s is available...", SandboxBaseImage))
	m.appendLog(id, "Creating Container", 60, fmt.Sprintf("Creating sandbox container %s and installing %s...", cName, spec.Package))

	var cmd string
	if runner.IsDemo() {
		cmd = "ZUNO_SANDBOX_CLI_INSTALL " + spec.ID
	} else if runner.Target() == "windows" {
		cmd = fmt.Sprintf(
			`docker rm -f %s *> $null; docker run -d --name %s --network %s -v %s:/workspace -w /workspace %s sleep infinity; if ($LASTEXITCODE -ne 0) { exit 1 }; docker exec %s npm install -g %s`,
			cName, cName, SandboxNetworkName, SandboxVolumeName, SandboxBaseImage, cName, spec.Package,
		)
	} else {
		cmd = fmt.Sprintf(
			`docker rm -f %s >/dev/null 2>&1 || true; docker run -d --restart unless-stopped --name %s --network %s -v %s:/workspace -w /workspace %s sleep infinity && docker exec %s npm install -g %s`,
			security.ShellQuote(cName), security.ShellQuote(cName), SandboxNetworkName, SandboxVolumeName, SandboxBaseImage, security.ShellQuote(cName), security.ShellQuote(spec.Package),
		)
	}

	res, err := runner.Run(ctx, cmd)
	if err != nil || res.ExitCode != 0 {
		return fmt.Errorf("failed to install %s in container: %s %v", spec.Name, strings.TrimSpace(res.Stderr), err)
	}

	m.appendLog(id, "Validating CLI", 85, fmt.Sprintf("Validating %s inside %s...", spec.Binary, cName))
	return m.runValidateCLI(ctx, id, runner, cliID)
}

func (m *SandboxJobManager) runValidateCLI(ctx context.Context, id string, runner SandboxRunner, cliID string) error {
	spec, _ := getCLISpec(cliID)
	cName := "zuno-cli-" + spec.ID
	cmd := fmt.Sprintf("docker exec %s sh -c %s", security.ShellQuote(cName), security.ShellQuote(fmt.Sprintf("command -v %s && (%s --version 2>/dev/null || true)", spec.Binary, spec.Binary)))
	if runner.Target() == "windows" {
		cmd = fmt.Sprintf(`docker exec %s sh -c "command -v %s"`, cName, spec.Binary)
	}
	if runner.IsDemo() {
		cmd = "ZUNO_SANDBOX_CLI_VALIDATE " + spec.ID
	}
	res, err := runner.Run(ctx, cmd)
	if err != nil || res.ExitCode != 0 {
		return fmt.Errorf("%s validation failed inside %s: %s", spec.Name, cName, strings.TrimSpace(res.Stderr))
	}
	m.appendLog(id, "Validated", 100, fmt.Sprintf("%s is operational inside %s (%s).", spec.Name, cName, strings.TrimSpace(res.Stdout)))
	return nil
}

func (m *SandboxJobManager) runRemoveCLI(ctx context.Context, id string, runner SandboxRunner, cliID string) error {
	spec, _ := getCLISpec(cliID)
	cName := "zuno-cli-" + spec.ID
	m.appendLog(id, "Removing Container", 50, fmt.Sprintf("Removing sandbox container %s...", cName))
	cmd := fmt.Sprintf("docker rm -f %s", security.ShellQuote(cName))
	if runner.Target() == "windows" {
		cmd = fmt.Sprintf("docker rm -f %s", cName)
	}
	if runner.IsDemo() {
		cmd = "ZUNO_SANDBOX_CLI_REMOVE " + spec.ID
	}
	res, err := runner.Run(ctx, cmd)
	if err != nil || res.ExitCode != 0 {
		return fmt.Errorf("failed to remove %s: %s", cName, strings.TrimSpace(res.Stderr))
	}
	m.appendLog(id, "Removed", 100, fmt.Sprintf("Removed %s container %s.", spec.Name, cName))
	return nil
}
