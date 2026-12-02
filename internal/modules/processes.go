package modules

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"zuno/internal/sshcore"
)

// ProcessInfo represents a single running Linux process from ps.
type ProcessInfo struct {
	PID     int     `json:"pid"`
	PPID    int     `json:"ppid"`
	User    string  `json:"user"`
	CPU     float64 `json:"cpu"`
	Mem     float64 `json:"mem"`
	RSSKB   int64   `json:"rssKb"`
	State   string  `json:"state"`
	Elapsed string  `json:"elapsed"`
	Command string  `json:"command"`
	Args    string  `json:"args"`
}

// TaskManagerSnapshot bundles host resource telemetry and the active process table.
type TaskManagerSnapshot struct {
	Overview  ServerOverview `json:"overview"`
	Load1     string         `json:"load1"`
	Load5     string         `json:"load5"`
	Load15    string         `json:"load15"`
	Total     int            `json:"total"`
	Running   int            `json:"running"`
	Sleeping  int            `json:"sleeping"`
	Stopped   int            `json:"stopped"`
	Zombie    int            `json:"zombie"`
	SwapTotal string         `json:"swapTotal"`
	SwapUsed  string         `json:"swapUsed"`
	Processes []ProcessInfo  `json:"processes"`
}

// GetTaskManager fetches host CPU/memory/swap telemetry and top processes in one SSH exec call.
func GetTaskManager(ctx context.Context, s sshcore.Session) (TaskManagerSnapshot, error) {
	cmd := `ZUNO_TASKS=1; echo "HOSTNAME=$(hostname -f 2>/dev/null || hostname)"; echo "OS=$(grep -m1 '^PRETTY_NAME=' /etc/os-release 2>/dev/null | cut -d= -f2- | tr -d '"')"; echo "KERNEL=$(uname -r)"; echo "UPTIME=$(uptime -p 2>/dev/null || uptime)"; echo "LOAD=$(cut -d' ' -f1-3 /proc/loadavg 2>/dev/null)"; echo "MEM_TOTAL=$(free -m 2>/dev/null | awk '/Mem:/{print $2}')"; echo "MEM_USED=$(free -m 2>/dev/null | awk '/Mem:/{print $3}')"; echo "SWAP_TOTAL=$(free -m 2>/dev/null | awk '/Swap:/{print $2}')"; echo "SWAP_USED=$(free -m 2>/dev/null | awk '/Swap:/{print $3}')"; echo "CPU_CORES=$(nproc 2>/dev/null)"; echo "IP=$(hostname -I 2>/dev/null | awk '{print $1}')"; df -h / 2>/dev/null | awk 'NR==2{printf "DISK_TOTAL=%s\nDISK_USED=%s\nDISK_PCT=%s\n", $2, $3, $5}'; echo "===PS==="; (ps -eo pid=,ppid=,user:32=,pcpu=,pmem=,rss=,stat=,etime=,comm=,args= --sort=-pcpu 2>/dev/null || ps -eo pid,ppid,user,%cpu,%mem,rss,stat,etime,comm,args 2>/dev/null | tail -n +2) | head -n 150`
	if s.IsDemo() {
		cmd = "ZUNO_TASKS"
	}
	res, err := s.Exec(ctx, cmd)
	if err != nil {
		return TaskManagerSnapshot{}, err
	}

	var snap TaskManagerSnapshot
	inPS := false
	for _, rawLine := range strings.Split(res.Stdout, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" {
			continue
		}
		if line == "===PS===" {
			inPS = true
			continue
		}
		if !inPS {
			k, v, ok := strings.Cut(line, "=")
			if !ok {
				continue
			}
			switch k {
			case "HOSTNAME":
				snap.Overview.Hostname = v
			case "OS":
				snap.Overview.OS = v
			case "KERNEL":
				snap.Overview.Kernel = v
			case "UPTIME":
				snap.Overview.Uptime = v
			case "LOAD":
				snap.Overview.Load = v
				loads := strings.Fields(v)
				if len(loads) >= 1 {
					snap.Load1 = loads[0]
				}
				if len(loads) >= 2 {
					snap.Load5 = loads[1]
				}
				if len(loads) >= 3 {
					snap.Load15 = loads[2]
				}
			case "MEM_TOTAL":
				snap.Overview.MemTotal = v
			case "MEM_USED":
				snap.Overview.MemUsed = v
			case "SWAP_TOTAL":
				snap.SwapTotal = v
			case "SWAP_USED":
				snap.SwapUsed = v
			case "CPU_CORES":
				snap.Overview.CPUCores = v
			case "IP":
				snap.Overview.IP = v
			case "DISK_TOTAL":
				snap.Overview.DiskTotal = v
			case "DISK_USED":
				snap.Overview.DiskUsed = v
			case "DISK_PCT":
				snap.Overview.DiskPct = v
			}
			continue
		}

		proc, ok := parseProcessLine(line)
		if !ok {
			continue
		}
		snap.Processes = append(snap.Processes, proc)
		snap.Total++
		switch {
		case strings.HasPrefix(proc.State, "R"):
			snap.Running++
		case strings.HasPrefix(proc.State, "Z"):
			snap.Zombie++
		case strings.HasPrefix(proc.State, "T") || strings.HasPrefix(proc.State, "t"):
			snap.Stopped++
		default:
			snap.Sleeping++
		}
	}
	return snap, nil
}

func parseProcessLine(line string) (ProcessInfo, bool) {
	fields := strings.Fields(line)
	if len(fields) < 9 {
		return ProcessInfo{}, false
	}
	pid, err := strconv.Atoi(fields[0])
	if err != nil || pid <= 0 {
		return ProcessInfo{}, false
	}
	ppid, _ := strconv.Atoi(fields[1])
	cpu, _ := strconv.ParseFloat(fields[3], 64)
	mem, _ := strconv.ParseFloat(fields[4], 64)
	rss, _ := strconv.ParseInt(fields[5], 10, 64)

	args := fields[8]
	if len(fields) > 9 {
		args = strings.Join(fields[9:], " ")
	}
	return ProcessInfo{
		PID:     pid,
		PPID:    ppid,
		User:    fields[2],
		CPU:     cpu,
		Mem:     mem,
		RSSKB:   rss,
		State:   fields[6],
		Elapsed: fields[7],
		Command: fields[8],
		Args:    args,
	}, true
}

// SignalProcess sends an allowlisted POSIX signal to a validated PID.
func SignalProcess(ctx context.Context, s sshcore.Session, pid int, signal string) (sshcore.ExecResult, error) {
	if pid <= 1 {
		return sshcore.ExecResult{}, errors.New("refusing to signal PID <= 1")
	}
	sig := strings.ToUpper(strings.TrimPrefix(strings.TrimSpace(signal), "SIG"))
	switch sig {
	case "TERM", "KILL", "HUP", "STOP", "CONT":
	default:
		return sshcore.ExecResult{}, errors.New("invalid signal: allowed TERM, KILL, HUP, STOP, CONT")
	}
	return s.Exec(ctx, fmt.Sprintf("kill -%s %d", sig, pid))
}
