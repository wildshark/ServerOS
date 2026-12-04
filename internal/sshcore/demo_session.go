package sshcore

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"path"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"zuno/internal/security"
)

type demoFile struct {
	isDir   bool
	content []byte
	mode    string
	modTime time.Time
}

// DemoSession simulates an Ubuntu 24.04 LTS server over plain SSH for offline/sandbox exploration.
type DemoSession struct {
	mu         sync.RWMutex
	profile    ServerProfile
	files      map[string]*demoFile
	services   map[string]string // unit -> active|inactive|failed
	containers map[string]demoContainer
	cronLines  []string
	authKeys   []string
	ufwRules   []string
	packages   map[string]string
	processes  []demoProcess
	sandboxOn  bool
	sandboxCLI map[string]bool
	gitBranch  string
	gitDirty   bool
	tunnelSrv  *http.Server
	tunnelAddr string
}

type demoProcess struct {
	PID     int
	PPID    int
	User    string
	CPU     float64
	Mem     float64
	RSSKB   int64
	State   string
	Elapsed string
	Command string
	Args    string
}

type demoContainer struct {
	ID     string
	Name   string
	Image  string
	Status string
	Ports  string
}

// NewDemoSession creates a stateful simulated Linux server.
func NewDemoSession(profile ServerProfile) *DemoSession {
	now := time.Now().UTC()
	d := &DemoSession{
		profile: profile,
		files: map[string]*demoFile{
			"/":                                     {isDir: true, mode: "drwxr-xr-x", modTime: now},
			"/etc":                                  {isDir: true, mode: "drwxr-xr-x", modTime: now},
			"/etc/nginx":                            {isDir: true, mode: "drwxr-xr-x", modTime: now},
			"/etc/nginx/sites-enabled":              {isDir: true, mode: "drwxr-xr-x", modTime: now},
			"/etc/nginx/sites-enabled/api.conf":     {mode: "-rw-r--r--", modTime: now, content: []byte("server {\n    listen 80;\n    server_name api.prod-eu-01.internal;\n    location / {\n        proxy_pass http://127.0.0.1:8080;\n        proxy_set_header Host $host;\n    }\n}\n")},
			"/etc/nginx/sites-enabled/grafana.conf": {mode: "-rw-r--r--", modTime: now, content: []byte("server {\n    listen 443 ssl;\n    server_name metrics.prod-eu-01.internal;\n    location / {\n        proxy_pass http://127.0.0.1:3000;\n    }\n}\n")},
			"/var":                                  {isDir: true, mode: "drwxr-xr-x", modTime: now},
			"/var/log":                              {isDir: true, mode: "drwxr-xr-x", modTime: now},
			"/var/log/syslog":                       {mode: "-rw-r-----", modTime: now, content: []byte("Nov 29 09:30:01 prod-eu-01 systemd[1]: Started Zuno Telemetry.\nNov 29 09:35:12 prod-eu-01 sshd[4120]: Accepted publickey for ubuntu from 10.24.1.8 port 55210\n")},
			"/home":                                 {isDir: true, mode: "drwxr-xr-x", modTime: now},
			"/root":                                 {isDir: true, mode: "drwx------", modTime: now},
			"/root/uploads":                         {isDir: true, mode: "drwxr-xr-x", modTime: now},
			"/home/ubuntu":                          {isDir: true, mode: "drwxr-xr-x", modTime: now},
			"/home/ubuntu/.ssh":                     {isDir: true, mode: "drwx------", modTime: now},
			"/home/ubuntu/.ssh/authorized_keys":     {mode: "-rw-------", modTime: now, content: []byte("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockProdAdminKeyForDemoMode admin@workstation\n")},
			"/srv":                                  {isDir: true, mode: "drwxr-xr-x", modTime: now},
			"/srv/app":                              {isDir: true, mode: "drwxr-xr-x", modTime: now},
			"/srv/app/README.md":                    {mode: "-rw-r--r--", modTime: now, content: []byte("# Production API Service\nRunning on 127.0.0.1:8080\n")},
			"/srv/app/docker-compose.yml":           {mode: "-rw-r--r--", modTime: now, content: []byte("services:\n  api:\n    image: ghcr.io/acme/api:2.4.1\n    ports:\n      - \"127.0.0.1:8080:8080\"\n  redis:\n    image: redis:7.4-alpine\n")},
		},
		services: map[string]string{
			"nginx.service":        "active",
			"docker.service":       "active",
			"postgresql.service":   "active",
			"redis-server.service": "active",
			"ssh.service":          "active",
			"fail2ban.service":     "active",
			"certbot.timer":        "active",
		},
		containers: map[string]demoContainer{
			"c1a2b3c4": {ID: "c1a2b3c4", Name: "acme-api", Image: "ghcr.io/acme/api:2.4.1", Status: "Up 4 days (healthy)", Ports: "127.0.0.1:8080->8080/tcp"},
			"d5e6f7a8": {ID: "d5e6f7a8", Name: "redis-cache", Image: "redis:7.4-alpine", Status: "Up 12 days", Ports: "127.0.0.1:6379->6379/tcp"},
			"e9f0a1b2": {ID: "e9f0a1b2", Name: "grafana", Image: "grafana/grafana:11.2.0", Status: "Up 12 days", Ports: "127.0.0.1:3000->3000/tcp"},
		},
		cronLines: []string{
			"0 2 * * * /usr/local/bin/pg_backup.sh >> /var/log/backup.log 2>&1",
			"*/5 * * * * /usr/bin/curl -fsS http://127.0.0.1:8080/healthz > /dev/null",
			"30 3 * * 0 /usr/bin/certbot renew --quiet",
		},
		authKeys: []string{
			"ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockProdAdminKeyForDemoMode admin@workstation",
			"ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIMockCIKeyDeployerBot ci-runner@github",
		},
		ufwRules: []string{
			"22/tcp ALLOW IN Anywhere",
			"80/tcp ALLOW IN Anywhere",
			"443/tcp ALLOW IN Anywhere",
			"8080/tcp DENY IN Anywhere",
		},
		packages: map[string]string{
			"nginx":         "1.24.0-2ubuntu7.1",
			"docker-ce":     "5:27.3.1-1~ubuntu.24.04~noble",
			"git":           "1:2.43.0-1ubuntu7.1",
			"ufw":           "0.36.2-6",
			"fail2ban":      "1.0.2-3ubuntu0.1",
			"postgresql-16": "16.4-0ubuntu0.24.04.2",
			"htop":          "3.3.0-4build1",
		},
		processes: []demoProcess{
			{PID: 1, PPID: 0, User: "root", CPU: 0.1, Mem: 0.2, RSSKB: 14200, State: "Ss", Elapsed: "18-04:12:05", Command: "systemd", Args: "/sbin/init splash"},
			{PID: 412, PPID: 1, User: "root", CPU: 0.3, Mem: 0.5, RSSKB: 82400, State: "Ss", Elapsed: "18-04:12:01", Command: "systemd-journald", Args: "/lib/systemd/systemd-journald"},
			{PID: 892, PPID: 1, User: "root", CPU: 0.4, Mem: 0.8, RSSKB: 131072, State: "Ssl", Elapsed: "18-04:11:50", Command: "fail2ban-server", Args: "/usr/bin/python3 /usr/bin/fail2ban-server -xf start"},
			{PID: 1021, PPID: 1, User: "www-data", CPU: 1.8, Mem: 1.2, RSSKB: 196608, State: "S", Elapsed: "12-09:15:30", Command: "nginx", Args: "nginx: worker process"},
			{PID: 1140, PPID: 1, User: "root", CPU: 2.4, Mem: 3.1, RSSKB: 508000, State: "Ssl", Elapsed: "18-04:11:44", Command: "dockerd", Args: "/usr/bin/dockerd -H fd:// --containerd=/run/containerd/containerd.sock"},
			{PID: 1388, PPID: 1, User: "postgres", CPU: 6.2, Mem: 14.5, RSSKB: 2375680, State: "Ss", Elapsed: "18-04:11:40", Command: "postgres", Args: "/usr/lib/postgresql/16/bin/postgres -D /var/lib/postgresql/16/main"},
			{PID: 1490, PPID: 1, User: "redis", CPU: 1.5, Mem: 2.8, RSSKB: 458752, State: "Ssl", Elapsed: "12-09:14:10", Command: "redis-server", Args: "/usr/bin/redis-server 127.0.0.1:6379"},
			{PID: 2044, PPID: 1140, User: "ubuntu", CPU: 18.4, Mem: 8.9, RSSKB: 1458176, State: "Rl", Elapsed: "04-02:18:45", Command: "acme-api", Args: "/srv/app/acme-api --port=8080 --workers=8"},
			{PID: 2195, PPID: 1140, User: "grafana", CPU: 4.1, Mem: 6.4, RSSKB: 1048576, State: "Ssl", Elapsed: "12-09:12:00", Command: "grafana-server", Args: "/usr/share/grafana/bin/grafana server --homepath=/usr/share/grafana"},
			{PID: 4120, PPID: 1, User: "root", CPU: 0.2, Mem: 0.4, RSSKB: 65536, State: "Ss", Elapsed: "00:42:18", Command: "sshd", Args: "sshd: ubuntu@pts/0"},
			{PID: 4512, PPID: 2044, User: "ubuntu", CPU: 11.7, Mem: 7.3, RSSKB: 1196032, State: "Rl", Elapsed: "01:15:09", Command: "node", Args: "node /srv/app/worker/queue-consumer.js"},
			{PID: 4890, PPID: 1, User: "ubuntu", CPU: 3.6, Mem: 4.2, RSSKB: 688128, State: "S", Elapsed: "00:28:54", Command: "python3", Args: "python3 /usr/local/bin/metrics_collector.py"},
		},
		sandboxCLI: map[string]bool{},
		gitBranch:  "main",
	}

	d.startLocalDemoWeb()
	return d
}

func (d *DemoSession) startLocalDemoWeb() {
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = fmt.Fprintf(w, `<!doctype html><html><body style="font-family:system-ui;background:#0f172a;color:#e2e8f0;padding:24px;">
		<h2 style="color:#fbbf24;margin-top:0;">Internal Service Preview (Tunneled over SSH)</h2>
		<p>Path: <code>%s</code> | Host: <code>prod-eu-01.internal</code></p>
		<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-top:16px;">
		<div style="background:#1e293b;padding:14px;border-radius:8px;border:1px solid #334155;"><strong>API Health</strong><div style="color:#34d399;font-size:20px;margin-top:4px;">200 OK</div></div>
		<div style="background:#1e293b;padding:14px;border-radius:8px;border:1px solid #334155;"><strong>p95 Latency</strong><div style="color:#38bdf8;font-size:20px;margin-top:4px;">14.2 ms</div></div>
		<div style="background:#1e293b;padding:14px;border-radius:8px;border:1px solid #334155;"><strong>Active Workers</strong><div style="color:#fbbf24;font-size:20px;margin-top:4px;">8 / 8</div></div>
		</div></body></html>`, r.URL.Path)
	})
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err == nil {
		d.tunnelAddr = ln.Addr().String()
		d.tunnelSrv = &http.Server{Handler: mux}
		go func() { _ = d.tunnelSrv.Serve(ln) }()
	}
}

func (d *DemoSession) ID() string             { return d.profile.ID }
func (d *DemoSession) Profile() PublicProfile { return d.profile.Redact(true) }
func (d *DemoSession) IsDemo() bool           { return true }

func (d *DemoSession) Exec(_ context.Context, cmd string) (ExecResult, error) {
	d.mu.Lock()
	defer d.mu.Unlock()

	trimmed := strings.TrimSpace(cmd)
	var out string
	switch {
	case strings.HasPrefix(trimmed, "ZUNO_OVERVIEW"):
		sec := time.Now().Unix() % 7
		memUsed := 6120 + sec*18
		load1 := 0.36 + float64(sec)*0.03
		out = fmt.Sprintf("HOSTNAME=prod-eu-01.internal\nOS=Ubuntu 24.04.1 LTS\nKERNEL=6.8.0-45-generic\nUPTIME=up 18 days, 4 hours, 12 minutes\nLOAD=%.2f 0.38 0.31\nMEM_TOTAL=16384\nMEM_USED=%d\nCPU_CORES=8\nIP=10.24.0.14\nDISK_TOTAL=120G\nDISK_USED=48G\nDISK_PCT=40%%\n", load1, memUsed)
	case strings.HasPrefix(trimmed, "ZUNO_SANDBOX_STATUS"):
		netOK := 0
		volOK := 0
		if d.sandboxOn {
			netOK = 1
			volOK = 1
		}
		claudeSt := "missing"
		if d.sandboxCLI["claude"] {
			claudeSt = "true"
		}
		opencodeSt := "missing"
		if d.sandboxCLI["opencode"] {
			opencodeSt = "true"
		}
		geminiSt := "missing"
		if d.sandboxCLI["gemini"] {
			geminiSt = "true"
		}
		out = fmt.Sprintf("DOCKER_BIN=1\nDOCKER_VER=27.3.1\nDOCKER_RUN=1\nNET_OK=%d\nVOL_OK=%d\nCLI_zuno-cli-claude=%s\nCLI_zuno-cli-opencode=%s\nCLI_zuno-cli-gemini=%s\n", netOK, volOK, claudeSt, opencodeSt, geminiSt)
	case strings.HasPrefix(trimmed, "ZUNO_SANDBOX_INSTALL_DOCKER"):
		out = "docker 27.3.1 installed (demo)\n"
	case strings.HasPrefix(trimmed, "ZUNO_SANDBOX_START_DOCKER"):
		out = "docker service started (demo)\n"
	case strings.HasPrefix(trimmed, "ZUNO_SANDBOX_SETUP"):
		d.sandboxOn = true
		out = "zuno-sandbox-net created\nzuno-sandbox-workspace created\nnode:22-alpine ready\n"
	case strings.HasPrefix(trimmed, "ZUNO_SANDBOX_CLI_INSTALL "):
		cli := strings.TrimSpace(strings.TrimPrefix(trimmed, "ZUNO_SANDBOX_CLI_INSTALL "))
		d.sandboxOn = true
		d.sandboxCLI[cli] = true
		out = fmt.Sprintf("installed %s in zuno-cli-%s (demo)\n", cli, cli)
	case strings.HasPrefix(trimmed, "ZUNO_SANDBOX_CLI_VALIDATE "):
		cli := strings.TrimSpace(strings.TrimPrefix(trimmed, "ZUNO_SANDBOX_CLI_VALIDATE "))
		if d.sandboxCLI[cli] {
			out = fmt.Sprintf("/usr/local/bin/%s v1.0.0-sandbox\n", cli)
		} else {
			return ExecResult{Stderr: "container not found", ExitCode: 1}, errors.New("container not found")
		}
	case strings.HasPrefix(trimmed, "ZUNO_SANDBOX_CLI_REMOVE "):
		cli := strings.TrimSpace(strings.TrimPrefix(trimmed, "ZUNO_SANDBOX_CLI_REMOVE "))
		delete(d.sandboxCLI, cli)
		out = fmt.Sprintf("removed zuno-cli-%s\n", cli)
	case strings.HasPrefix(trimmed, "ZUNO_VPS_TRAFFIC"):
		now := time.Now().UTC()
		ts := now.Format("02/Jan/2006:15:04:05 +0000")
		sec := now.Unix() % 60
		rx := 482910400 + sec*18432
		tx := 194821120 + sec*9216
		out = fmt.Sprintf(
			"IFACE=eth0\nRX=%d\nTX=%d\nCONNS=14\n===ACCESS===\n"+
				"10.24.1.8 - - [%s] \"GET /api/v1/orders?limit=25 HTTP/2.0\" 200 4820 \"-\" \"Mozilla/5.0\" 0.018\n"+
				"172.16.4.19 - - [%s] \"POST /api/v1/checkout HTTP/2.0\" 201 1240 \"-\" \"Stripe-Webhook/1.0\" 0.044\n"+
				"185.220.101.44 - - [%s] \"GET /../../etc/passwd HTTP/1.1\" 403 162 \"-\" \"curl/8.5.0\" 0.003\n"+
				"10.24.0.2 - - [%s] \"GET /healthz HTTP/1.1\" 200 64 \"-\" \"kube-probe/1.30\" 0.002\n",
			rx, tx, ts, ts, ts, ts,
		)
	case strings.HasPrefix(trimmed, "ZUNO_TASKS"):
		sec := time.Now().Unix() % 7
		memUsed := 6120 + sec*18
		load1 := 0.36 + float64(sec)*0.03
		var b strings.Builder
		fmt.Fprintf(&b, "HOSTNAME=prod-eu-01.internal\nOS=Ubuntu 24.04.1 LTS\nKERNEL=6.8.0-45-generic\nUPTIME=up 18 days, 4 hours, 12 minutes\nLOAD=%.2f 0.38 0.31\nMEM_TOTAL=16384\nMEM_USED=%d\nSWAP_TOTAL=2048\nSWAP_USED=128\nCPU_CORES=8\nIP=10.24.0.14\nDISK_TOTAL=120G\nDISK_USED=48G\nDISK_PCT=40%%\n===PS===\n", load1, memUsed)
		for i, p := range d.processes {
			cpu := p.CPU
			if p.State[0] == 'R' || p.CPU > 1.0 {
				jitter := float64((int(sec)+i)%5-2) * 0.3
				cpu = max(0.1, cpu+jitter)
			}
			fmt.Fprintf(&b, "%d %d %s %.1f %.1f %d %s %s %s %s\n", p.PID, p.PPID, p.User, cpu, p.Mem, p.RSSKB, p.State, p.Elapsed, p.Command, p.Args)
		}
		out = b.String()
	case strings.HasPrefix(trimmed, "kill -"):
		parts := strings.Fields(trimmed)
		if len(parts) >= 3 {
			sig := strings.TrimPrefix(parts[1], "-")
			pid, err := strconv.Atoi(parts[2])
			if err == nil {
				for i, p := range d.processes {
					if p.PID != pid {
						continue
					}
					switch sig {
					case "TERM", "KILL":
						d.processes = append(d.processes[:i], d.processes[i+1:]...)
						out = fmt.Sprintf("sent %s to %d\n", sig, pid)
					case "STOP":
						d.processes[i].State = "T"
						out = fmt.Sprintf("stopped %d\n", pid)
					case "CONT":
						d.processes[i].State = "S"
						out = fmt.Sprintf("continued %d\n", pid)
					default:
						out = fmt.Sprintf("sent %s to %d\n", sig, pid)
					}
					break
				}
			}
		}
	case strings.HasPrefix(trimmed, "systemctl list-units"):
		var b strings.Builder
		keys := make([]string, 0, len(d.services))
		for k := range d.services {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			st := d.services[k]
			sub := "running"
			if st != "active" {
				sub = "dead"
			}
			fmt.Fprintf(&b, "%s|loaded|%s|%s|Managed systemd unit %s\n", k, st, sub, k)
		}
		out = b.String()
	case strings.HasPrefix(trimmed, "systemctl "):
		parts := strings.Fields(trimmed)
		if len(parts) >= 3 {
			action := parts[1]
			unit := strings.Trim(parts[2], "'\"")
			switch action {
			case "start", "restart", "reload":
				d.services[unit] = "active"
			case "stop":
				d.services[unit] = "inactive"
			}
			out = fmt.Sprintf("systemctl %s %s: ok\n", action, unit)
		}
	case strings.HasPrefix(trimmed, "docker ps"):
		var b strings.Builder
		for _, c := range d.containers {
			fmt.Fprintf(&b, "%s|%s|%s|%s|%s\n", c.ID, c.Name, c.Image, c.Status, c.Ports)
		}
		out = b.String()
	case strings.HasPrefix(trimmed, "docker "):
		parts := strings.Fields(trimmed)
		if len(parts) >= 3 {
			action := parts[1]
			cid := strings.Trim(parts[2], "'\"")
			if c, ok := d.containers[cid]; ok {
				switch action {
				case "start", "restart":
					c.Status = "Up 1 minute"
				case "stop":
					c.Status = "Exited (0) 2 seconds ago"
				case "logs":
					out = fmt.Sprintf("[%s] listening on :8080\n[%s] healthcheck passed\n", c.Name, c.Name)
				}
				d.containers[cid] = c
			}
		}
	case strings.HasPrefix(trimmed, "journalctl"):
		out = strings.Join([]string{
			"2026-11-29T09:30:01Z prod-eu-01 systemd[1]: Started acme-api.service.",
			"2026-11-29T09:32:14Z prod-eu-01 nginx[1021]: 10.24.0.2 - GET /healthz 200 1ms",
			"2026-11-29T09:35:12Z prod-eu-01 sshd[4120]: Accepted publickey for ubuntu from 10.24.1.8 port 55210",
			"2026-11-29T09:38:44Z prod-eu-01 fail2ban.actions[892]: Ban 185.220.101.44",
			"2026-11-29T09:39:50Z prod-eu-01 kernel: [1569821.12] TCP: eth0 link up 10Gbps",
		}, "\n")
	case strings.HasPrefix(trimmed, "crontab -l"):
		out = strings.Join(d.cronLines, "\n") + "\n"
	case strings.HasPrefix(trimmed, "ZUNO_CRON_SET "):
		raw := strings.TrimPrefix(trimmed, "ZUNO_CRON_SET ")
		d.cronLines = strings.Split(strings.TrimSpace(raw), "\n")
		out = "crontab updated"
	case strings.HasPrefix(trimmed, "nginx -t"):
		out = "nginx: the configuration file /etc/nginx/nginx.conf syntax is ok\nnginx: configuration file /etc/nginx/nginx.conf test is successful\n"
	case strings.HasPrefix(trimmed, "ss "):
		out = strings.Join([]string{
			"tcp|LISTEN|0.0.0.0:22|sshd",
			"tcp|LISTEN|0.0.0.0:80|nginx",
			"tcp|LISTEN|0.0.0.0:443|nginx",
			"tcp|LISTEN|127.0.0.1:3000|grafana",
			"tcp|LISTEN|127.0.0.1:5432|postgres",
			"tcp|LISTEN|127.0.0.1:6379|redis-server",
			"tcp|LISTEN|127.0.0.1:8080|acme-api",
		}, "\n")
	case strings.HasPrefix(trimmed, "df "):
		out = strings.Join([]string{
			"/dev/nvme0n1p1|ext4|100G|38G|57G|40%|/",
			"/dev/nvme1n1|ext4|500G|142G|358G|29%|/var/lib/docker",
			"tmpfs|tmpfs|7.8G|12M|7.8G|1%|/run",
		}, "\n")
	case strings.HasPrefix(trimmed, "ZUNO_SECURITY"):
		out = "===UFW===\nStatus: active\n" + strings.Join(d.ufwRules, "\n") +
			"\n===FAIL2BAN===\nsshd: currently banned 3 (185.220.101.44, 45.155.205.91, 91.240.118.172)\n" +
			"===LAST===\nubuntu   pts/0        10.24.1.8        Sun Nov 29 09:35   still logged in\nubuntu   pts/1        10.24.1.8        Sat Nov 28 18:10 - 21:44  (03:34)\n" +
			"===FAILED===\ninvalid   ssh:notty    185.220.101.44   Sun Nov 29 09:12 - 09:12  (00:00)\n"
	case strings.HasPrefix(trimmed, "ZUNO_SSHKEYS_LIST"):
		out = strings.Join(d.authKeys, "\n")
	case strings.HasPrefix(trimmed, "ZUNO_PACKAGES_LIST"):
		var b strings.Builder
		for k, v := range d.packages {
			fmt.Fprintf(&b, "%s|%s|installed\n", k, v)
		}
		out = b.String()
	case strings.HasPrefix(trimmed, "ZUNO_GIT_STATUS"):
		out = fmt.Sprintf("BRANCH=%s\nCOMMIT=a84f91c feat: add zero-downtime reload\nREMOTE=origin git@github.com:acme/prod-api.git\nSTATUS=M  config/production.yaml\n", d.gitBranch)
	case strings.HasPrefix(trimmed, "git "):
		out = "git command executed in /srv/app (demo)\n"
	default:
		out = fmt.Sprintf("executed: %s\n", trimmed)
	}

	return ExecResult{Stdout: out, ExitCode: 0, DurationMs: 6}, nil
}

// AddDemoAuthorizedKey appends an SSH key in demo mode.
func (d *DemoSession) AddDemoAuthorizedKey(key string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.authKeys = append(d.authKeys, strings.TrimSpace(key))
}

// RemoveDemoAuthorizedKey removes an SSH key by index in demo mode.
func (d *DemoSession) RemoveDemoAuthorizedKey(idx int) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if idx >= 0 && idx < len(d.authKeys) {
		d.authKeys = append(d.authKeys[:idx], d.authKeys[idx+1:]...)
	}
}

type demoPTY struct {
	mu      sync.Mutex
	session *DemoSession
	cwd     string
	inBuf   bytes.Buffer
	outCh   chan []byte
	closed  bool
}

func (s *DemoSession) StartPTY(cols, rows int) (PTYSession, error) {
	p := &demoPTY{
		session: s,
		cwd:     "/home/ubuntu",
		outCh:   make(chan []byte, 64),
	}
	p.outCh <- []byte("\r\n\x1b[1;34mWelcome to Zuno Demo Shell\x1b[0m (Ubuntu 24.04.1 LTS - prod-eu-01.internal)\r\nType 'help' for built-in commands.\r\n\x1b[1;34m┌──(\x1b[1;31mubuntu㉿prod-eu-01\x1b[1;34m)-[\x1b[1;37m~\x1b[1;34m]\r\n└─\x1b[1;31m$\x1b[0m ")
	return p, nil
}

func (p *demoPTY) Write(b []byte) (int, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.closed {
		return 0, io.ErrClosedPipe
	}
	for _, ch := range b {
		switch ch {
		case '\r', '\n':
			p.outCh <- []byte("\r\n")
			cmd := strings.TrimSpace(p.inBuf.String())
			p.inBuf.Reset()
			p.runCommand(cmd)
			p.outCh <- []byte(fmt.Sprintf("\x1b[1;34m┌──(\x1b[1;31mubuntu㉿prod-eu-01\x1b[1;34m)-[\x1b[1;37m%s\x1b[1;34m]\r\n└─\x1b[1;31m$\x1b[0m ", p.cwd))
		case 0x7f, 0x08: // backspace
			if p.inBuf.Len() > 0 {
				data := p.inBuf.Bytes()
				p.inBuf.Reset()
				p.inBuf.Write(data[:len(data)-1])
				p.outCh <- []byte("\b \b")
			}
		default:
			p.inBuf.WriteByte(ch)
			p.outCh <- []byte{ch}
		}
	}
	return len(b), nil
}

func (p *demoPTY) runCommand(cmd string) {
	if cmd == "" {
		return
	}
	parts := strings.Fields(cmd)
	switch parts[0] {
	case "help":
		p.outCh <- []byte("Available demo commands: ls, pwd, cd, whoami, uname, uptime, df, free, docker, systemctl, clear, help\r\n")
	case "clear":
		p.outCh <- []byte("\x1b[2J\x1b[H")
	case "pwd":
		p.outCh <- []byte(p.cwd + "\r\n")
	case "whoami":
		p.outCh <- []byte("ubuntu\r\n")
	case "uname":
		p.outCh <- []byte("Linux prod-eu-01.internal 6.8.0-45-generic x86_64 GNU/Linux\r\n")
	case "uptime":
		p.outCh <- []byte(" 09:42:10 up 18 days,  4:12,  1 user,  load average: 0.42, 0.38, 0.31\r\n")
	case "cd":
		target := "/home/ubuntu"
		if len(parts) > 1 {
			if strings.HasPrefix(parts[1], "/") {
				target = path.Clean(parts[1])
			} else {
				target = path.Clean(path.Join(p.cwd, parts[1]))
			}
		}
		p.cwd = target
	case "ls":
		entries, err := p.session.SFTPList(p.cwd)
		if err != nil {
			p.outCh <- []byte(err.Error() + "\r\n")
			return
		}
		var names []string
		for _, e := range entries {
			if e.IsDir {
				names = append(names, "\x1b[1;34m"+e.Name+"/\x1b[0m")
			} else {
				names = append(names, e.Name)
			}
		}
		p.outCh <- []byte(strings.Join(names, "  ") + "\r\n")
	case "free":
		p.outCh <- []byte("               total        used        free      shared  buff/cache   available\r\nMem:           16384        6140        4912         220        5332        9720\r\n")
	case "df":
		res, _ := p.session.Exec(context.Background(), "df -h")
		p.outCh <- []byte(strings.ReplaceAll(res.Stdout, "\n", "\r\n"))
	default:
		p.outCh <- []byte(fmt.Sprintf("demo-sh: %s: simulated command ok\r\n", parts[0]))
	}
}

func (p *demoPTY) Read(b []byte) (int, error) {
	chunk, ok := <-p.outCh
	if !ok {
		return 0, io.EOF
	}
	n := copy(b, chunk)
	return n, nil
}

func (p *demoPTY) Resize(_, _ int) error { return nil }

func (p *demoPTY) Close() error {
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.closed {
		p.closed = true
		close(p.outCh)
	}
	return nil
}

func (d *DemoSession) SFTPList(p string) ([]FileEntry, error) {
	clean, err := security.ValidatePOSIXPath(p)
	if err != nil {
		return nil, err
	}
	d.mu.RLock()
	defer d.mu.RUnlock()

	var out []FileEntry
	for fp, f := range d.files {
		if fp == clean {
			continue
		}
		if path.Dir(fp) == clean {
			out = append(out, FileEntry{
				Name:    path.Base(fp),
				Path:    fp,
				IsDir:   f.isDir,
				Size:    int64(len(f.content)),
				Mode:    f.mode,
				ModTime: f.modTime,
			})
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].IsDir != out[j].IsDir {
			return out[i].IsDir
		}
		return out[i].Name < out[j].Name
	})
	return out, nil
}

func (d *DemoSession) ensureParentsLocked(clean string) {
	now := time.Now().UTC()
	for dir := path.Dir(clean); dir != "/" && dir != "."; dir = path.Dir(dir) {
		if _, exists := d.files[dir]; !exists {
			d.files[dir] = &demoFile{isDir: true, mode: "drwxr-xr-x", modTime: now}
		}
	}
}

func (d *DemoSession) SFTPStat(p string) (FileEntry, error) {
	clean, err := security.ValidatePOSIXPath(p)
	if err != nil {
		return FileEntry{}, err
	}
	d.mu.RLock()
	defer d.mu.RUnlock()
	f, ok := d.files[clean]
	if !ok {
		return FileEntry{}, errors.New("path not found")
	}
	return FileEntry{
		Name:    path.Base(clean),
		Path:    clean,
		IsDir:   f.isDir,
		Size:    int64(len(f.content)),
		Mode:    f.mode,
		ModTime: f.modTime,
	}, nil
}

func (d *DemoSession) SFTPRead(p string) ([]byte, error) {
	clean, err := security.ValidatePOSIXPath(p)
	if err != nil {
		return nil, err
	}
	d.mu.RLock()
	defer d.mu.RUnlock()
	f, ok := d.files[clean]
	if !ok || f.isDir {
		return nil, errors.New("file not found")
	}
	return append([]byte(nil), f.content...), nil
}

func (d *DemoSession) SFTPWrite(p string, data []byte) error {
	clean, err := security.ValidatePOSIXPath(p)
	if err != nil {
		return err
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	d.ensureParentsLocked(clean)
	d.files[clean] = &demoFile{
		isDir:   false,
		content: append([]byte(nil), data...),
		mode:    "-rw-r--r--",
		modTime: time.Now().UTC(),
	}
	return nil
}

func (d *DemoSession) SFTPUploadStream(p string, r io.Reader) (int64, error) {
	clean, err := security.ValidatePOSIXPath(p)
	if err != nil {
		return 0, err
	}
	// Cap demo in-memory upload per file at 256 MB to protect host RAM while supporting large demo tests
	data, err := io.ReadAll(io.LimitReader(r, 256<<20))
	if err != nil {
		return 0, err
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	d.ensureParentsLocked(clean)
	d.files[clean] = &demoFile{
		isDir:   false,
		content: data,
		mode:    "-rw-r--r--",
		modTime: time.Now().UTC(),
	}
	return int64(len(data)), nil
}

func (d *DemoSession) SFTPDownloadStream(p string, w io.Writer) (int64, error) {
	clean, err := security.ValidatePOSIXPath(p)
	if err != nil {
		return 0, err
	}
	d.mu.RLock()
	f, ok := d.files[clean]
	var data []byte
	if ok && !f.isDir {
		data = f.content
	}
	d.mu.RUnlock()
	if !ok || f.isDir {
		return 0, errors.New("file not found")
	}
	n, err := w.Write(data)
	return int64(n), err
}

func (d *DemoSession) SFTPMkdir(p string) error {
	clean, err := security.ValidatePOSIXPath(p)
	if err != nil {
		return err
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	d.ensureParentsLocked(clean)
	d.files[clean] = &demoFile{isDir: true, mode: "drwxr-xr-x", modTime: time.Now().UTC()}
	return nil
}

func (d *DemoSession) SFTPRename(oldPath, newPath string) error {
	cleanOld, err := security.ValidatePOSIXPath(oldPath)
	if err != nil {
		return err
	}
	cleanNew, err := security.ValidatePOSIXPath(newPath)
	if err != nil {
		return err
	}
	if cleanOld == "/" || cleanNew == "/" {
		return errors.New("refusing to rename root")
	}
	if cleanNew == cleanOld {
		return nil
	}
	if strings.HasPrefix(cleanNew, cleanOld+"/") {
		return errors.New("cannot move a directory into itself")
	}

	d.mu.Lock()
	defer d.mu.Unlock()
	orig, ok := d.files[cleanOld]
	if !ok {
		return errors.New("source path not found")
	}
	d.ensureParentsLocked(cleanNew)
	d.files[cleanNew] = orig
	delete(d.files, cleanOld)

	prefix := cleanOld + "/"
	for k, v := range d.files {
		if strings.HasPrefix(k, prefix) {
			rel := strings.TrimPrefix(k, prefix)
			d.files[path.Join(cleanNew, rel)] = v
			delete(d.files, k)
		}
	}
	return nil
}

func (d *DemoSession) SFTPRemove(p string) error {
	clean, err := security.ValidatePOSIXPath(p)
	if err != nil {
		return err
	}
	if clean == "/" {
		return errors.New("refusing to remove root")
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	delete(d.files, clean)
	prefix := clean + "/"
	for k := range d.files {
		if strings.HasPrefix(k, prefix) {
			delete(d.files, k)
		}
	}
	return nil
}

func (d *DemoSession) DialTunnel(_ string) (net.Conn, error) {
	if d.tunnelAddr == "" {
		return nil, errors.New("demo tunnel unavailable")
	}
	return net.Dial("tcp", d.tunnelAddr)
}

func (d *DemoSession) Close() error {
	if d.tunnelSrv != nil {
		_ = d.tunnelSrv.Close()
	}
	return nil
}
