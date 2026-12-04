package wsl

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf16"

	"zuno/internal/security"
)

var distroNamePattern = regexp.MustCompile(`^[a-zA-Z0-9._-]{1,64}$`)

// Manager coordinates WSL distribution detection, local shells, ConPTY sessions, cross-FS browsing, Docker in WSL2, and resource monitoring.
type Manager struct {
	mu       sync.RWMutex
	dataDir  string
	profiles []TerminalProfile
}

// NewManager initializes the WSL & Local Shell Manager.
func NewManager(dataDir string) *Manager {
	m := &Manager{
		dataDir:  dataDir,
		profiles: []TerminalProfile{},
	}
	m.loadProfiles()
	return m
}

// ValidateDistroName ensures a WSL distro name contains only safe characters.
func ValidateDistroName(name string) error {
	if !distroNamePattern.MatchString(name) {
		return fmt.Errorf("invalid WSL distribution name %q", name)
	}
	return nil
}

// DecodeWSLOutput converts UTF-16LE (from wsl.exe) or UTF-8 bytes into clean UTF-8 text.
func DecodeWSLOutput(raw []byte) string {
	if len(raw) == 0 {
		return ""
	}
	// Strip UTF-16LE BOM if present
	if len(raw) >= 2 && raw[0] == 0xFF && raw[1] == 0xFE {
		raw = raw[2:]
		return decodeUTF16LE(raw)
	}
	// Heuristic: wsl.exe emits null-byte interleaved ASCII in UTF-16LE
	if len(raw) >= 4 && raw[1] == 0 && raw[3] == 0 {
		return decodeUTF16LE(raw)
	}
	return strings.ReplaceAll(string(raw), "\x00", "")
}

func decodeUTF16LE(b []byte) string {
	n := len(b) / 2
	u16 := make([]uint16, n)
	for i := 0; i < n; i++ {
		u16[i] = binary.LittleEndian.Uint16(b[i*2 : i*2+2])
	}
	return string(utf16.Decode(u16))
}

// ParseWSLList parses the output of `wsl.exe -l -v`.
func ParseWSLList(text string) []DistroInfo {
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	var out []DistroInfo
	for _, raw := range lines {
		ln := strings.TrimSpace(raw)
		if ln == "" {
			continue
		}
		up := strings.ToUpper(ln)
		if strings.HasPrefix(up, "NAME") && strings.Contains(up, "VERSION") {
			continue
		}
		if strings.Contains(up, "WINDOWS SUBSYSTEM FOR LINUX HAS NO INSTALLED") {
			continue
		}
		isDef := false
		if strings.HasPrefix(ln, "*") {
			isDef = true
			ln = strings.TrimSpace(ln[1:])
		}
		fields := strings.Fields(ln)
		if len(fields) < 3 {
			continue
		}
		ver, err := strconv.Atoi(fields[len(fields)-1])
		if err != nil {
			continue
		}
		state := fields[len(fields)-2]
		name := strings.Join(fields[:len(fields)-2], " ")
		out = append(out, DistroInfo{
			Name:      name,
			State:     state,
			Version:   ver,
			IsDefault: isDef,
		})
	}
	return out
}

// ListDistros detects installed WSL distributions on Windows (returns empty slice cleanly on non-Windows).
func (m *Manager) ListDistros(ctx context.Context) ([]DistroInfo, bool, error) {
	if runtime.GOOS != "windows" {
		return []DistroInfo{}, false, nil
	}
	wslBin, err := exec.LookPath("wsl.exe")
	if err != nil {
		return []DistroInfo{}, false, nil
	}
	runCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	out, err := exec.CommandContext(runCtx, wslBin, "-l", "-v").CombinedOutput()
	decoded := DecodeWSLOutput(out)
	if err != nil && len(decoded) == 0 {
		return []DistroInfo{}, true, err
	}
	return ParseWSLList(decoded), true, nil
}

// ListLocalShells enumerates PowerShell, CMD, Git Bash, and all detected WSL distros.
func (m *Manager) ListLocalShells(ctx context.Context) []LocalShellInfo {
	var shells []LocalShellInfo

	if runtime.GOOS == "windows" {
		if ps, err := exec.LookPath("pwsh.exe"); err == nil {
			shells = append(shells, LocalShellInfo{ID: "powershell", Name: "PowerShell 7", Kind: "powershell", Command: ps, Available: true})
		} else if ps, err := exec.LookPath("powershell.exe"); err == nil {
			shells = append(shells, LocalShellInfo{ID: "powershell", Name: "Windows PowerShell", Kind: "powershell", Command: ps, Available: true})
		}
		if cmdPath, err := exec.LookPath("cmd.exe"); err == nil {
			shells = append(shells, LocalShellInfo{ID: "cmd", Name: "Command Prompt (CMD)", Kind: "cmd", Command: cmdPath, Available: true})
		}
		if gitBash := findGitBash(); gitBash != "" {
			shells = append(shells, LocalShellInfo{ID: "gitbash", Name: "Git Bash", Kind: "gitbash", Command: gitBash + " --login -i", Available: true})
		}
		distros, _, _ := m.ListDistros(ctx)
		for _, d := range distros {
			shells = append(shells, LocalShellInfo{
				ID:        "wsl:" + d.Name,
				Name:      fmt.Sprintf("WSL %d · %s", d.Version, d.Name),
				Kind:      "wsl",
				Distro:    d.Name,
				Command:   fmt.Sprintf("wsl.exe -d %s", d.Name),
				Available: true,
			})
		}
	} else {
		if sh, err := exec.LookPath("bash"); err == nil {
			shells = append(shells, LocalShellInfo{ID: "bash", Name: "Bash", Kind: "gitbash", Command: sh, Available: true})
		}
	}
	return shells
}

func findGitBash() string {
	candidates := []string{
		`C:\Program Files\Git\bin\bash.exe`,
		`C:\Program Files (x86)\Git\bin\bash.exe`,
	}
	for _, c := range candidates {
		if _, err := os.Stat(c); err == nil {
			return `"` + c + `"`
		}
	}
	if p, err := exec.LookPath("bash.exe"); err == nil {
		// Avoid Windows System32\bash.exe WSL shim when looking specifically for Git Bash
		if !strings.Contains(strings.ToLower(p), `system32\bash.exe`) {
			return `"` + p + `"`
		}
	}
	return ""
}

// BuildPTYCommand resolves the executable command line and working directory for a shell/profile.
func (m *Manager) BuildPTYCommand(kind, distro, profileID string) (string, string, []string, error) {
	var prof *TerminalProfile
	if profileID != "" {
		m.mu.RLock()
		for i := range m.profiles {
			if m.profiles[i].ID == profileID {
				cp := m.profiles[i]
				prof = &cp
				break
			}
		}
		m.mu.RUnlock()
		if prof != nil {
			kind = prof.Kind
			if prof.Distro != "" {
				distro = prof.Distro
			}
		}
	}

	var env []string
	if prof != nil {
		for k, v := range prof.Env {
			env = append(env, k+"="+v)
		}
	}

	switch strings.ToLower(kind) {
	case "powershell":
		bin := "powershell.exe"
		if p, err := exec.LookPath("pwsh.exe"); err == nil {
			bin = p
		}
		cmd := bin + " -NoLogo"
		if prof != nil && prof.StartupCmd != "" {
			cmd += " -NoExit -Command " + prof.StartupCmd
		}
		return cmd, workDirOrHome(prof), env, nil

	case "cmd":
		cmd := "cmd.exe"
		if prof != nil && prof.StartupCmd != "" {
			cmd += " /K " + prof.StartupCmd
		}
		return cmd, workDirOrHome(prof), env, nil

	case "gitbash":
		gb := findGitBash()
		if gb == "" {
			return "", "", nil, errors.New("Git Bash (bash.exe) not found on this system")
		}
		return gb + " --login -i", workDirOrHome(prof), env, nil

	case "wsl":
		if distro != "" {
			if err := ValidateDistroName(distro); err != nil {
				return "", "", nil, err
			}
		}
		cmd := "wsl.exe"
		if distro != "" {
			cmd += " -d " + distro
		}
		if prof != nil && prof.StartDir != "" {
			cmd += " --cd " + prof.StartDir
		}
		if prof != nil && prof.StartupCmd != "" {
			cmd += " -- bash -lc " + security.ShellQuote(prof.StartupCmd+"; exec bash")
		}
		return cmd, "", env, nil

	default:
		return "", "", nil, fmt.Errorf("unsupported shell kind %q", kind)
	}
}

func workDirOrHome(prof *TerminalProfile) string {
	if prof != nil && prof.StartDir != "" {
		return prof.StartDir
	}
	if h, err := os.UserHomeDir(); err == nil {
		return h
	}
	return ""
}

// ExecWSL executes a Linux command natively inside the target WSL distribution.
func (m *Manager) ExecWSL(ctx context.Context, distro, command string) (ExecResult, error) {
	if err := ValidateDistroName(distro); err != nil {
		return ExecResult{}, err
	}
	if strings.TrimSpace(command) == "" {
		return ExecResult{}, errors.New("command cannot be empty")
	}
	start := time.Now()
	runCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()

	cmd := exec.CommandContext(runCtx, "wsl.exe", "-d", distro, "--", "bash", "-lc", command)
	var outBuf, errBuf bytes.Buffer
	cmd.Stdout = &outBuf
	cmd.Stderr = &errBuf
	err := cmd.Run()
	exitCode := 0
	if err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			exitCode = ee.ExitCode()
		} else {
			exitCode = 1
		}
	}
	return ExecResult{
		Stdout:     outBuf.String(),
		Stderr:     errBuf.String(),
		ExitCode:   exitCode,
		DurationMs: max(1, time.Since(start).Milliseconds()),
	}, nil
}

// TerminateDistro stops a running WSL distribution (`wsl.exe --terminate <distro>`).
func (m *Manager) TerminateDistro(ctx context.Context, distro string) error {
	if err := ValidateDistroName(distro); err != nil {
		return err
	}
	return exec.CommandContext(ctx, "wsl.exe", "--terminate", distro).Run()
}

// SetDefaultDistro sets the default WSL distribution (`wsl.exe --set-default <distro>`).
func (m *Manager) SetDefaultDistro(ctx context.Context, distro string) error {
	if err := ValidateDistroName(distro); err != nil {
		return err
	}
	return exec.CommandContext(ctx, "wsl.exe", "--set-default", distro).Run()
}

// GetResources collects live CPU, memory, disk, dev-tool, and SSH daemon status from a WSL distro.
func (m *Manager) GetResources(ctx context.Context, distro string) (ResourceMetrics, error) {
	if err := ValidateDistroName(distro); err != nil {
		return ResourceMetrics{}, err
	}
	distros, _, _ := m.ListDistros(ctx)
	var dInfo DistroInfo
	for _, d := range distros {
		if d.Name == distro {
			dInfo = d
			break
		}
	}
	script := `echo "LOAD=$(cat /proc/loadavg 2>/dev/null | awk '{print $1,$2,$3}')"; ` +
		`echo "MEM=$(free -m 2>/dev/null | awk '/Mem:/ {print $2,$3}')"; ` +
		`echo "DISK=$(df -h / 2>/dev/null | awk 'NR==2 {print $2,$3,$5}')"; ` +
		`echo "UP=$(uptime -p 2>/dev/null || echo up)"; ` +
		`echo "SSH=$(pgrep -x sshd >/dev/null 2>&1 && echo 1 || echo 0)"; ` +
		`for t in git node python3 go docker code ssh sshd; do command -v $t >/dev/null 2>&1 && echo "TOOL=$t"; done`
	res, err := m.ExecWSL(ctx, distro, script)
	if err != nil {
		return ResourceMetrics{}, err
	}
	metrics := ResourceMetrics{
		Distro:      distro,
		State:       dInfo.State,
		Version:     dInfo.Version,
		DevTools:    make(map[string]bool),
		CollectedAt: time.Now().UTC().Format(time.RFC3339),
	}
	for _, line := range strings.Split(res.Stdout, "\n") {
		ln := strings.TrimSpace(line)
		switch {
		case strings.HasPrefix(ln, "LOAD="):
			metrics.LoadAvg = strings.TrimPrefix(ln, "LOAD=")
			parts := strings.Fields(metrics.LoadAvg)
			if len(parts) > 0 {
				if v, pErr := strconv.ParseFloat(parts[0], 64); pErr == nil {
					metrics.CPUPercent = fmt.Sprintf("%.1f%%", min(100.0, v*25.0))
				}
			}
		case strings.HasPrefix(ln, "MEM="):
			parts := strings.Fields(strings.TrimPrefix(ln, "MEM="))
			if len(parts) >= 2 {
				metrics.MemTotalMB, _ = strconv.ParseInt(parts[0], 10, 64)
				metrics.MemUsedMB, _ = strconv.ParseInt(parts[1], 10, 64)
			}
		case strings.HasPrefix(ln, "DISK="):
			parts := strings.Fields(strings.TrimPrefix(ln, "DISK="))
			if len(parts) >= 3 {
				metrics.DiskTotal, metrics.DiskUsed, metrics.DiskPct = parts[0], parts[1], parts[2]
			}
		case strings.HasPrefix(ln, "UP="):
			metrics.Uptime = strings.TrimPrefix(ln, "UP=")
		case strings.HasPrefix(ln, "SSH="):
			metrics.SSHRunning = strings.TrimPrefix(ln, "SSH=") == "1"
		case strings.HasPrefix(ln, "TOOL="):
			metrics.DevTools[strings.TrimPrefix(ln, "TOOL=")] = true
		}
	}
	return metrics, nil
}

// ListContainers lists Docker containers running inside a WSL2 distribution.
func (m *Manager) ListContainers(ctx context.Context, distro string) ([]WSLContainer, error) {
	if err := ValidateDistroName(distro); err != nil {
		return nil, err
	}
	res, err := m.ExecWSL(ctx, distro, `docker ps -a --format "{{.ID}}\t{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.State}}\t{{.Ports}}"`)
	if err != nil {
		return nil, err
	}
	if res.ExitCode != 0 {
		return []WSLContainer{}, nil
	}
	var out []WSLContainer
	for _, ln := range strings.Split(res.Stdout, "\n") {
		ln = strings.TrimSpace(ln)
		if ln == "" {
			continue
		}
		p := strings.Split(ln, "\t")
		if len(p) < 5 {
			continue
		}
		ports := ""
		if len(p) > 5 {
			ports = p[5]
		}
		out = append(out, WSLContainer{ID: p[0], Name: p[1], Image: p[2], Status: p[3], State: p[4], Ports: ports})
	}
	return out, nil
}

// ControlContainer starts, stops, or restarts a Docker container inside WSL2.
func (m *Manager) ControlContainer(ctx context.Context, distro, containerID, action string) (ExecResult, error) {
	if err := ValidateDistroName(distro); err != nil {
		return ExecResult{}, err
	}
	if !security.ValidateIdentifier(containerID) {
		return ExecResult{}, fmt.Errorf("invalid container ID %q", containerID)
	}
	switch action {
	case "start", "stop", "restart":
	default:
		return ExecResult{}, fmt.Errorf("unsupported container action %q", action)
	}
	return m.ExecWSL(ctx, distro, fmt.Sprintf("docker %s %s", action, security.ShellQuote(containerID)))
}

// ListFiles lists directory contents on either the Windows host or inside a WSL distribution.
func (m *Manager) ListFiles(ctx context.Context, distro, reqPath string) ([]FileEntry, string, error) {
	if distro == "" {
		if reqPath == "" {
			reqPath, _ = os.UserHomeDir()
			if reqPath == "" {
				reqPath = `C:\`
			}
		}
		clean := filepath.Clean(reqPath)
		entries, err := os.ReadDir(clean)
		if err != nil {
			return nil, clean, err
		}
		out := make([]FileEntry, 0, len(entries))
		for _, e := range entries {
			info, _ := e.Info()
			var sz int64
			var mod time.Time
			if info != nil {
				sz = info.Size()
				mod = info.ModTime()
			}
			out = append(out, FileEntry{
				Name:    e.Name(),
				Path:    filepath.Join(clean, e.Name()),
				IsDir:   e.IsDir(),
				Size:    sz,
				ModTime: mod,
			})
		}
		sort.Slice(out, func(i, j int) bool {
			if out[i].IsDir != out[j].IsDir {
				return out[i].IsDir
			}
			return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
		})
		return out, clean, nil
	}

	if err := ValidateDistroName(distro); err != nil {
		return nil, "", err
	}
	if reqPath == "" {
		reqPath = "/home"
	}
	cmd := fmt.Sprintf(`ls -la --time-style=full-iso %s | awk 'NR>1 {t=substr($1,1,1); n=$9; for(i=10;i<=NF;i++) n=n" "$i; if(n!="." && n!="..") printf "%s\t%s\t%s\t%s\n", t, $5, $6"T"$7, n}'`, security.ShellQuote(reqPath), "%s", "%s", "%s", "%s")
	res, err := m.ExecWSL(ctx, distro, cmd)
	if err != nil {
		return nil, reqPath, err
	}
	var out []FileEntry
	for _, ln := range strings.Split(res.Stdout, "\n") {
		ln = strings.TrimSpace(ln)
		if ln == "" {
			continue
		}
		p := strings.SplitN(ln, "\t", 4)
		if len(p) < 4 {
			continue
		}
		sz, _ := strconv.ParseInt(p[1], 10, 64)
		mod, _ := time.Parse("2006-01-02T15:04:05", strings.Split(p[2], ".")[0])
		name := p[3]
		full := strings.TrimRight(reqPath, "/") + "/" + name
		if reqPath == "/" {
			full = "/" + name
		}
		out = append(out, FileEntry{
			Name:    name,
			Path:    full,
			IsDir:   p[0] == "d",
			Size:    sz,
			ModTime: mod,
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].IsDir != out[j].IsDir {
			return out[i].IsDir
		}
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	return out, reqPath, nil
}

// ReadFile reads a text file from either Windows or a WSL distribution.
func (m *Manager) ReadFile(ctx context.Context, distro, targetPath string) (string, error) {
	if distro == "" {
		b, err := os.ReadFile(filepath.Clean(targetPath))
		return string(b), err
	}
	if err := ValidateDistroName(distro); err != nil {
		return "", err
	}
	res, err := m.ExecWSL(ctx, distro, "head -c 524288 "+security.ShellQuote(targetPath))
	if err != nil {
		return "", err
	}
	if res.ExitCode != 0 {
		return "", errors.New(strings.TrimSpace(res.Stderr))
	}
	return res.Stdout, nil
}

// WriteFile writes content to a file on Windows or inside WSL.
func (m *Manager) WriteFile(ctx context.Context, distro, targetPath, content string) error {
	if distro == "" {
		return os.WriteFile(filepath.Clean(targetPath), []byte(content), 0644)
	}
	if err := ValidateDistroName(distro); err != nil {
		return err
	}
	runCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(runCtx, "wsl.exe", "-d", distro, "--", "tee", targetPath)
	cmd.Stdin = strings.NewReader(content)
	return cmd.Run()
}

// ListProfiles returns saved terminal startup profiles.
func (m *Manager) ListProfiles() []TerminalProfile {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]TerminalProfile, len(m.profiles))
	copy(out, m.profiles)
	return out
}

// SaveProfile creates or updates a WSL/local terminal startup profile.
func (m *Manager) SaveProfile(p TerminalProfile) (TerminalProfile, error) {
	if strings.TrimSpace(p.Name) == "" {
		return TerminalProfile{}, errors.New("profile name is required")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if p.ID == "" {
		p.ID = fmt.Sprintf("prof-%d", time.Now().UnixNano())
	}
	updated := false
	for i := range m.profiles {
		if m.profiles[i].ID == p.ID {
			m.profiles[i] = p
			updated = true
			break
		}
	}
	if !updated {
		m.profiles = append(m.profiles, p)
	}
	m.saveProfilesLocked()
	return p, nil
}

// DeleteProfile deletes a saved terminal profile by ID.
func (m *Manager) DeleteProfile(id string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	kept := make([]TerminalProfile, 0, len(m.profiles))
	for _, p := range m.profiles {
		if p.ID != id {
			kept = append(kept, p)
		}
	}
	m.profiles = kept
	m.saveProfilesLocked()
}

func (m *Manager) loadProfiles() {
	if m.dataDir != "" {
		raw, err := os.ReadFile(filepath.Join(m.dataDir, "wsl_profiles.json"))
		if err == nil && len(raw) > 0 && json.Unmarshal(raw, &m.profiles) == nil {
			return
		}
	}
	m.profiles = []TerminalProfile{
		{ID: "prof-ps", Name: "PowerShell Workspace", Kind: "powershell", StartDir: "", StartupCmd: ""},
		{ID: "prof-cmd", Name: "Command Prompt", Kind: "cmd"},
		{ID: "prof-gitbash", Name: "Git Bash", Kind: "gitbash"},
		{ID: "prof-wsl-default", Name: "WSL Default Linux", Kind: "wsl", StartDir: "~"},
	}
}

func (m *Manager) saveProfilesLocked() {
	if m.dataDir == "" {
		return
	}
	if b, err := json.MarshalIndent(m.profiles, "", "  "); err == nil {
		_ = os.WriteFile(filepath.Join(m.dataDir, "wsl_profiles.json"), b, 0600)
	}
}
