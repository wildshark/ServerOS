package wsl

import "time"

// DistroInfo describes an installed Windows Subsystem for Linux distribution.
type DistroInfo struct {
	Name      string `json:"name"`
	State     string `json:"state"`   // "Running" | "Stopped"
	Version   int    `json:"version"` // 1 or 2
	IsDefault bool   `json:"isDefault"`
}

// LocalShellInfo describes an available local Windows/WSL shell target.
type LocalShellInfo struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Kind      string `json:"kind"` // "powershell" | "cmd" | "gitbash" | "wsl"
	Distro    string `json:"distro,omitempty"`
	Command   string `json:"command"`
	Available bool   `json:"available"`
}

// TerminalProfile stores startup configuration for a WSL or local shell profile.
type TerminalProfile struct {
	ID         string            `json:"id"`
	Name       string            `json:"name"`
	Kind       string            `json:"kind"` // "wsl" | "powershell" | "cmd" | "gitbash"
	Distro     string            `json:"distro,omitempty"`
	StartDir   string            `json:"startDir,omitempty"`
	StartupCmd string            `json:"startupCmd,omitempty"`
	Env        map[string]string `json:"env,omitempty"`
}

// ResourceMetrics holds CPU, memory, and disk usage for a WSL instance.
type ResourceMetrics struct {
	Distro      string `json:"distro"`
	State       string `json:"state"`
	Version     int    `json:"version"`
	CPUPercent  string `json:"cpuPercent"`
	LoadAvg     string `json:"loadAvg"`
	MemTotalMB  int64  `json:"memTotalMb"`
	MemUsedMB   int64  `json:"memUsedMb"`
	DiskTotal   string `json:"diskTotal"`
	DiskUsed    string `json:"diskUsed"`
	DiskPct     string `json:"diskPct"`
	Uptime      string `json:"uptime"`
	DevTools    map[string]bool `json:"devTools"`
	SSHRunning  bool   `json:"sshRunning"`
	CollectedAt string `json:"collectedAt"`
}

// WSLContainer represents a Docker/container workload running inside WSL2.
type WSLContainer struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Image  string `json:"image"`
	Status string `json:"status"`
	State  string `json:"state"`
	Ports  string `json:"ports"`
}

// FileEntry represents a file or directory across Windows or WSL filesystems.
type FileEntry struct {
	Name    string    `json:"name"`
	Path    string    `json:"path"`
	IsDir   bool      `json:"isDir"`
	Size    int64     `json:"size"`
	ModTime time.Time `json:"modTime"`
}

// ExecResult holds the output of a command executed inside WSL or a local shell.
type ExecResult struct {
	Stdout     string `json:"stdout"`
	Stderr     string `json:"stderr"`
	ExitCode   int    `json:"exitCode"`
	DurationMs int64  `json:"durationMs"`
}
