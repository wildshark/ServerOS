package modules

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"path"
	"strings"
	"time"

	"zuno/internal/security"
	"zuno/internal/sshcore"
)

// ServerOverview summarizes host telemetry over plain SSH.
type ServerOverview struct {
	Hostname  string `json:"hostname"`
	OS        string `json:"os"`
	Kernel    string `json:"kernel"`
	Uptime    string `json:"uptime"`
	Load      string `json:"load"`
	MemTotal  string `json:"memTotal"`
	MemUsed   string `json:"memUsed"`
	CPUCores  string `json:"cpuCores"`
	IP        string `json:"ip"`
	DiskTotal string `json:"diskTotal"`
	DiskUsed  string `json:"diskUsed"`
	DiskPct   string `json:"diskPct"`
}

// GetOverview fetches basic host telemetry in a single SSH exec call.
func GetOverview(ctx context.Context, s sshcore.Session) (ServerOverview, error) {
	cmd := `ZUNO_OVERVIEW=1; echo "HOSTNAME=$(hostname -f 2>/dev/null || hostname)"; echo "OS=$(grep -m1 '^PRETTY_NAME=' /etc/os-release 2>/dev/null | cut -d= -f2- | tr -d '"')"; echo "KERNEL=$(uname -r)"; echo "UPTIME=$(uptime -p 2>/dev/null || uptime)"; echo "LOAD=$(cut -d' ' -f1-3 /proc/loadavg 2>/dev/null)"; echo "MEM_TOTAL=$(free -m 2>/dev/null | awk '/Mem:/{print $2}')"; echo "MEM_USED=$(free -m 2>/dev/null | awk '/Mem:/{print $3}')"; echo "CPU_CORES=$(nproc 2>/dev/null)"; echo "IP=$(hostname -I 2>/dev/null | awk '{print $1}')"; df -h / 2>/dev/null | awk 'NR==2{printf "DISK_TOTAL=%s\nDISK_USED=%s\nDISK_PCT=%s\n", $2, $3, $5}'`
	if s.IsDemo() {
		cmd = "ZUNO_OVERVIEW"
	}
	res, err := s.Exec(ctx, cmd)
	if err != nil {
		return ServerOverview{}, err
	}
	var ov ServerOverview
	for _, line := range strings.Split(res.Stdout, "\n") {
		k, v, ok := strings.Cut(strings.TrimSpace(line), "=")
		if !ok {
			continue
		}
		switch k {
		case "HOSTNAME":
			ov.Hostname = v
		case "OS":
			ov.OS = v
		case "KERNEL":
			ov.Kernel = v
		case "UPTIME":
			ov.Uptime = v
		case "LOAD":
			ov.Load = v
		case "MEM_TOTAL":
			ov.MemTotal = v
		case "MEM_USED":
			ov.MemUsed = v
		case "CPU_CORES":
			ov.CPUCores = v
		case "IP":
			ov.IP = v
		case "DISK_TOTAL":
			ov.DiskTotal = v
		case "DISK_USED":
			ov.DiskUsed = v
		case "DISK_PCT":
			ov.DiskPct = v
		}
	}
	return ov, nil
}

// ServiceUnit represents a systemd unit.
type ServiceUnit struct {
	Name        string `json:"name"`
	Load        string `json:"load"`
	Active      string `json:"active"`
	Sub         string `json:"sub"`
	Description string `json:"description"`
}

// ListServices lists systemd services.
func ListServices(ctx context.Context, s sshcore.Session) ([]ServiceUnit, error) {
	cmd := `systemctl list-units --type=service --all --no-pager --no-legend | awk '{name=$1; load=$2; active=$3; sub=$4; $1=$2=$3=$4=""; desc=substr($0,5); print name "|" load "|" active "|" sub "|" desc}' | head -n 80`
	res, err := s.Exec(ctx, cmd)
	if err != nil {
		return nil, err
	}
	var out []ServiceUnit
	for _, line := range strings.Split(res.Stdout, "\n") {
		parts := strings.SplitN(strings.TrimSpace(line), "|", 5)
		if len(parts) < 4 || parts[0] == "" {
			continue
		}
		desc := ""
		if len(parts) == 5 {
			desc = strings.TrimSpace(parts[4])
		}
		out = append(out, ServiceUnit{
			Name:        parts[0],
			Load:        parts[1],
			Active:      parts[2],
			Sub:         parts[3],
			Description: desc,
		})
	}
	return out, nil
}

// ControlService runs start|stop|restart|reload on a validated systemd unit.
func ControlService(ctx context.Context, s sshcore.Session, unit, action string) (sshcore.ExecResult, error) {
	if !security.ValidateIdentifier(unit) {
		return sshcore.ExecResult{}, errors.New("invalid service unit name")
	}
	switch action {
	case "start", "stop", "restart", "reload":
	default:
		return sshcore.ExecResult{}, errors.New("invalid service action")
	}
	return s.Exec(ctx, fmt.Sprintf("systemctl %s %s", action, security.ShellQuote(unit)))
}

// ContainerInfo represents a Docker container.
type ContainerInfo struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Image  string `json:"image"`
	Status string `json:"status"`
	Ports  string `json:"ports"`
}

// ListContainers lists Docker containers.
func ListContainers(ctx context.Context, s sshcore.Session) ([]ContainerInfo, error) {
	cmd := `docker ps -a --format '{{.ID}}|{{.Names}}|{{.Image}}|{{.Status}}|{{.Ports}}'`
	res, err := s.Exec(ctx, cmd)
	if err != nil {
		return nil, err
	}
	var out []ContainerInfo
	for _, line := range strings.Split(res.Stdout, "\n") {
		parts := strings.SplitN(strings.TrimSpace(line), "|", 5)
		if len(parts) < 4 || parts[0] == "" {
			continue
		}
		ports := ""
		if len(parts) == 5 {
			ports = parts[4]
		}
		out = append(out, ContainerInfo{
			ID:     parts[0],
			Name:   parts[1],
			Image:  parts[2],
			Status: parts[3],
			Ports:  ports,
		})
	}
	return out, nil
}

// ControlContainer runs start|stop|restart|logs on a validated container ID/name.
func ControlContainer(ctx context.Context, s sshcore.Session, id, action string) (sshcore.ExecResult, error) {
	if !security.ValidateIdentifier(id) {
		return sshcore.ExecResult{}, errors.New("invalid container identifier")
	}
	switch action {
	case "start", "stop", "restart":
		return s.Exec(ctx, fmt.Sprintf("docker %s %s", action, security.ShellQuote(id)))
	case "logs":
		return s.Exec(ctx, fmt.Sprintf("docker logs --tail 80 %s", security.ShellQuote(id)))
	default:
		return sshcore.ExecResult{}, errors.New("invalid container action")
	}
}

// GetLogs fetches recent journalctl logs, optionally filtered by unit.
func GetLogs(ctx context.Context, s sshcore.Session, unit string, lines int) (string, error) {
	if lines <= 0 || lines > 500 {
		lines = 100
	}
	cmd := fmt.Sprintf("journalctl -n %d --no-pager -o short-iso", lines)
	if unit != "" {
		if !security.ValidateIdentifier(unit) {
			return "", errors.New("invalid unit filter")
		}
		cmd = fmt.Sprintf("journalctl -u %s -n %d --no-pager -o short-iso", security.ShellQuote(unit), lines)
	}
	res, err := s.Exec(ctx, cmd)
	if err != nil {
		return "", err
	}
	return res.Stdout, nil
}

// LogErrorEntry describes a detected error, critical failure, or warning in system logs.
type LogErrorEntry struct {
	ID       string `json:"id"`
	Severity string `json:"severity"` // "critical" | "error" | "warning"
	Source   string `json:"source"`
	Message  string `json:"message"`
}

// LogErrorReport summarizes system log anomalies for automated alerting.
type LogErrorReport struct {
	TotalScanned  int             `json:"totalScanned"`
	CriticalCount int             `json:"criticalCount"`
	ErrorCount    int             `json:"errorCount"`
	WarningCount  int             `json:"warningCount"`
	Entries       []LogErrorEntry `json:"entries"`
	CheckedAt     string          `json:"checkedAt"`
}

// CheckLogErrors scans recent system logs for critical, error, and warning events.
func CheckLogErrors(ctx context.Context, s sshcore.Session, unit string, lines int) (LogErrorReport, error) {
	if lines <= 0 || lines > 500 {
		lines = 150
	}
	raw, err := GetLogs(ctx, s, unit, lines)
	if err != nil {
		return LogErrorReport{}, err
	}
	return ParseLogErrors(raw), nil
}

// ParseLogErrors classifies log lines into critical, error, and warning entries.
func ParseLogErrors(raw string) LogErrorReport {
	report := LogErrorReport{
		Entries:   []LogErrorEntry{},
		CheckedAt: time.Now().UTC().Format(time.RFC3339),
	}
	seen := make(map[string]bool)
	for _, line := range strings.Split(strings.ReplaceAll(raw, "\r\n", "\n"), "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		report.TotalScanned++
		low := strings.ToLower(trimmed)

		sev := ""
		switch {
		case strings.Contains(low, "panic") || strings.Contains(low, "fatal") || strings.Contains(low, "emerg") || strings.Contains(low, "crit") || strings.Contains(low, "oom-killer") || strings.Contains(low, "segfault"):
			sev = "critical"
		case strings.Contains(low, "error") || strings.Contains(low, " err ") || strings.Contains(low, "failed") || strings.Contains(low, "exception") || strings.Contains(low, "connection refused"):
			sev = "error"
		case strings.Contains(low, "warn") || strings.Contains(low, "timeout") || strings.Contains(low, "denied"):
			sev = "warning"
		}
		if sev == "" {
			continue
		}

		sum := sha256.Sum256([]byte(trimmed))
		id := hex.EncodeToString(sum[:8])
		if seen[id] {
			continue
		}
		seen[id] = true

		source := extractLogSource(trimmed)
		switch sev {
		case "critical":
			report.CriticalCount++
		case "error":
			report.ErrorCount++
		case "warning":
			report.WarningCount++
		}
		report.Entries = append(report.Entries, LogErrorEntry{
			ID:       id,
			Severity: sev,
			Source:   source,
			Message:  trimmed,
		})
	}
	return report
}

func extractLogSource(line string) string {
	fields := strings.Fields(line)
	for _, f := range fields {
		if strings.HasSuffix(f, ":") && !strings.Contains(f, "://") && len(f) > 2 {
			clean := strings.TrimSuffix(f, ":")
			if idx := strings.Index(clean, "["); idx > 0 {
				clean = clean[:idx]
			}
			return clean
		}
	}
	return "system"
}

// GetCron returns the current user's crontab lines.
func GetCron(ctx context.Context, s sshcore.Session) ([]string, error) {
	res, err := s.Exec(ctx, "crontab -l 2>/dev/null || true")
	if err != nil {
		return nil, err
	}
	var lines []string
	for _, l := range strings.Split(res.Stdout, "\n") {
		if strings.TrimSpace(l) != "" {
			lines = append(lines, l)
		}
	}
	return lines, nil
}

// SaveCron updates the user's crontab safely via base64/single-quoted stdin.
func SaveCron(ctx context.Context, s sshcore.Session, lines []string) error {
	clean := make([]string, 0, len(lines))
	for _, l := range lines {
		l = strings.ReplaceAll(strings.TrimSpace(l), "\r", "")
		if l != "" {
			clean = append(clean, l)
		}
	}
	payload := strings.Join(clean, "\n") + "\n"
	if s.IsDemo() {
		_, err := s.Exec(ctx, "ZUNO_CRON_SET "+payload)
		return err
	}
	_, err := s.Exec(ctx, fmt.Sprintf("printf '%%s' %s | crontab -", security.ShellQuote(payload)))
	return err
}

// NginxSite represents an Nginx site configuration file.
type NginxSite struct {
	Name    string `json:"name"`
	Path    string `json:"path"`
	Content string `json:"content,omitempty"`
}

// ListNginxSites lists files in /etc/nginx/sites-enabled.
func ListNginxSites(ctx context.Context, s sshcore.Session) ([]NginxSite, error) {
	entries, err := s.SFTPList("/etc/nginx/sites-enabled")
	if err != nil {
		return nil, err
	}
	var sites []NginxSite
	for _, e := range entries {
		if !e.IsDir {
			sites = append(sites, NginxSite{Name: e.Name, Path: e.Path})
		}
	}
	return sites, nil
}

// TestNginx runs nginx -t.
func TestNginx(ctx context.Context, s sshcore.Session) (sshcore.ExecResult, error) {
	return s.Exec(ctx, "nginx -t 2>&1")
}

// PortEntry represents a listening socket.
type PortEntry struct {
	Proto   string `json:"proto"`
	State   string `json:"state"`
	Address string `json:"address"`
	Process string `json:"process"`
}

// ListPorts lists listening TCP/UDP sockets via ss.
func ListPorts(ctx context.Context, s sshcore.Session) ([]PortEntry, error) {
	cmd := `ss -tulnp 2>/dev/null | tail -n +2 | awk '{print $1 "|" $2 "|" $5 "|" $7}'`
	res, err := s.Exec(ctx, cmd)
	if err != nil {
		return nil, err
	}
	var out []PortEntry
	for _, line := range strings.Split(res.Stdout, "\n") {
		parts := strings.SplitN(strings.TrimSpace(line), "|", 4)
		if len(parts) < 3 || parts[0] == "" {
			continue
		}
		proc := ""
		if len(parts) == 4 {
			proc = parts[3]
		}
		out = append(out, PortEntry{
			Proto:   parts[0],
			State:   parts[1],
			Address: parts[2],
			Process: proc,
		})
	}
	return out, nil
}

// DiskMount represents a mounted filesystem from df -hT.
type DiskMount struct {
	Filesystem string `json:"filesystem"`
	Type       string `json:"type"`
	Size       string `json:"size"`
	Used       string `json:"used"`
	Avail      string `json:"avail"`
	UsePct     string `json:"usePct"`
	Mount      string `json:"mount"`
}

// ListDisks returns mounted filesystems.
func ListDisks(ctx context.Context, s sshcore.Session) ([]DiskMount, error) {
	cmd := `df -hT 2>/dev/null | tail -n +2 | awk '{print $1 "|" $2 "|" $3 "|" $4 "|" $5 "|" $6 "|" $7}'`
	res, err := s.Exec(ctx, cmd)
	if err != nil {
		return nil, err
	}
	var out []DiskMount
	for _, line := range strings.Split(res.Stdout, "\n") {
		parts := strings.SplitN(strings.TrimSpace(line), "|", 7)
		if len(parts) < 7 {
			continue
		}
		out = append(out, DiskMount{
			Filesystem: parts[0],
			Type:       parts[1],
			Size:       parts[2],
			Used:       parts[3],
			Avail:      parts[4],
			UsePct:     parts[5],
			Mount:      parts[6],
		})
	}
	return out, nil
}

// SecuritySummary holds firewall, fail2ban, and login history.
type SecuritySummary struct {
	UFW      []string `json:"ufw"`
	Fail2Ban []string `json:"fail2ban"`
	Logins   []string `json:"logins"`
	Failed   []string `json:"failed"`
}

// GetSecuritySummary inspects UFW, fail2ban, last, and lastb.
func GetSecuritySummary(ctx context.Context, s sshcore.Session) (SecuritySummary, error) {
	cmd := `echo "===UFW==="; ufw status 2>/dev/null || echo "ufw not installed"; echo "===FAIL2BAN==="; fail2ban-client status sshd 2>/dev/null || echo "fail2ban not active"; echo "===LAST==="; last -n 12 2>/dev/null; echo "===FAILED==="; lastb -n 12 2>/dev/null || true`
	if s.IsDemo() {
		cmd = "ZUNO_SECURITY"
	}
	res, err := s.Exec(ctx, cmd)
	if err != nil {
		return SecuritySummary{}, err
	}
	var sum SecuritySummary
	section := ""
	for _, line := range strings.Split(res.Stdout, "\n") {
		t := strings.TrimSpace(line)
		switch t {
		case "===UFW===":
			section = "ufw"
			continue
		case "===FAIL2BAN===":
			section = "f2b"
			continue
		case "===LAST===":
			section = "last"
			continue
		case "===FAILED===":
			section = "failed"
			continue
		}
		if t == "" {
			continue
		}
		switch section {
		case "ufw":
			sum.UFW = append(sum.UFW, t)
		case "f2b":
			sum.Fail2Ban = append(sum.Fail2Ban, t)
		case "last":
			sum.Logins = append(sum.Logins, t)
		case "failed":
			sum.Failed = append(sum.Failed, t)
		}
	}
	return sum, nil
}

// ListSSHKeys reads ~/.ssh/authorized_keys.
func ListSSHKeys(ctx context.Context, s sshcore.Session) ([]string, error) {
	cmd := `cat ~/.ssh/authorized_keys 2>/dev/null || true`
	if s.IsDemo() {
		cmd = "ZUNO_SSHKEYS_LIST"
	}
	res, err := s.Exec(ctx, cmd)
	if err != nil {
		return nil, err
	}
	var keys []string
	for _, line := range strings.Split(res.Stdout, "\n") {
		if t := strings.TrimSpace(line); t != "" && !strings.HasPrefix(t, "#") {
			keys = append(keys, t)
		}
	}
	return keys, nil
}

// AddSSHKey validates an OpenSSH public key and appends it to ~/.ssh/authorized_keys.
func AddSSHKey(ctx context.Context, s sshcore.Session, pubKey string) error {
	pubKey = strings.TrimSpace(pubKey)
	if strings.ContainsAny(pubKey, "\r\n") {
		return errors.New("public key must be a single line")
	}
	validPrefix := strings.HasPrefix(pubKey, "ssh-ed25519 ") ||
		strings.HasPrefix(pubKey, "ssh-rsa ") ||
		strings.HasPrefix(pubKey, "ecdsa-sha2-")
	if !validPrefix {
		return errors.New("unsupported public key format (expected ssh-ed25519, ssh-rsa, or ecdsa-sha2-*)")
	}
	if ds, ok := s.(*sshcore.DemoSession); ok {
		ds.AddDemoAuthorizedKey(pubKey)
		return nil
	}
	cmd := fmt.Sprintf("mkdir -p ~/.ssh && chmod 700 ~/.ssh && printf '%%s\\n' %s >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys", security.ShellQuote(pubKey))
	_, err := s.Exec(ctx, cmd)
	return err
}

// RemoveSSHKey removes an authorized_keys entry by 0-based index.
func RemoveSSHKey(ctx context.Context, s sshcore.Session, index int) error {
	if ds, ok := s.(*sshcore.DemoSession); ok {
		ds.RemoveDemoAuthorizedKey(index)
		return nil
	}
	keys, err := ListSSHKeys(ctx, s)
	if err != nil {
		return err
	}
	if index < 0 || index >= len(keys) {
		return errors.New("key index out of range")
	}
	remaining := append(keys[:index], keys[index+1:]...)
	payload := ""
	if len(remaining) > 0 {
		payload = strings.Join(remaining, "\n") + "\n"
	}
	cmd := fmt.Sprintf("printf '%%s' %s > ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys", security.ShellQuote(payload))
	_, err = s.Exec(ctx, cmd)
	return err
}

// PackageInfo represents an installed Linux package.
type PackageInfo struct {
	Name    string `json:"name"`
	Version string `json:"version"`
	Status  string `json:"status"`
}

// ListPackages lists installed packages across apt/dpkg, rpm, or apk.
func ListPackages(ctx context.Context, s sshcore.Session) ([]PackageInfo, error) {
	cmd := `if command -v dpkg-query >/dev/null; then dpkg-query -W -f='${Package}|${Version}|installed\n' | head -n 120; elif command -v rpm >/dev/null; then rpm -qa --qf '%{NAME}|%{VERSION}-%{RELEASE}|installed\n' | head -n 120; elif command -v apk >/dev/null; then apk info -v | awk -F- '{print $1 "|" $0 "|installed"}'; fi`
	if s.IsDemo() {
		cmd = "ZUNO_PACKAGES_LIST"
	}
	res, err := s.Exec(ctx, cmd)
	if err != nil {
		return nil, err
	}
	var out []PackageInfo
	for _, line := range strings.Split(res.Stdout, "\n") {
		parts := strings.SplitN(strings.TrimSpace(line), "|", 3)
		if len(parts) < 2 || parts[0] == "" {
			continue
		}
		st := "installed"
		if len(parts) == 3 {
			st = parts[2]
		}
		out = append(out, PackageInfo{Name: parts[0], Version: parts[1], Status: st})
	}
	return out, nil
}

// GitStatus summarizes a remote Git repository.
type GitStatus struct {
	RepoPath string   `json:"repoPath"`
	Branch   string   `json:"branch"`
	Commit   string   `json:"commit"`
	Remote   string   `json:"remote"`
	Changes  []string `json:"changes"`
}

// GetGitStatus inspects a Git repository on the remote host.
func GetGitStatus(ctx context.Context, s sshcore.Session, repoPath string) (GitStatus, error) {
	if repoPath == "" {
		repoPath = "/srv/app"
	}
	clean, err := security.ValidatePOSIXPath(repoPath)
	if err != nil {
		return GitStatus{}, err
	}
	cmd := fmt.Sprintf(`cd %s && echo "BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null)" && echo "COMMIT=$(git log -1 --oneline 2>/dev/null)" && echo "REMOTE=$(git remote -v 2>/dev/null | head -n 1)" && git status --short 2>/dev/null | sed 's/^/STATUS=/'`, security.ShellQuote(clean))
	if s.IsDemo() {
		cmd = "ZUNO_GIT_STATUS"
	}
	res, err := s.Exec(ctx, cmd)
	if err != nil {
		return GitStatus{}, err
	}
	gs := GitStatus{RepoPath: path.Clean(clean)}
	for _, line := range strings.Split(res.Stdout, "\n") {
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		switch k {
		case "BRANCH":
			gs.Branch = strings.TrimSpace(v)
		case "COMMIT":
			gs.Commit = strings.TrimSpace(v)
		case "REMOTE":
			gs.Remote = strings.TrimSpace(v)
		case "STATUS":
			if t := strings.TrimSpace(v); t != "" {
				gs.Changes = append(gs.Changes, t)
			}
		}
	}
	return gs, nil
}

// RunGitAction runs pull or fetch in a validated repository path.
func RunGitAction(ctx context.Context, s sshcore.Session, repoPath, action string) (sshcore.ExecResult, error) {
	clean, err := security.ValidatePOSIXPath(repoPath)
	if err != nil {
		return sshcore.ExecResult{}, err
	}
	switch action {
	case "pull", "fetch":
	default:
		return sshcore.ExecResult{}, errors.New("unsupported git action (allowed: pull, fetch)")
	}
	return s.Exec(ctx, fmt.Sprintf("git -C %s %s 2>&1", security.ShellQuote(clean), action))
}
