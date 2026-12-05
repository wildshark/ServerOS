package api

import (
	"archive/zip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/gorilla/websocket"

	"zuno/internal/browser"
	"zuno/internal/dbmanager"
	"zuno/internal/mcp"
	"zuno/internal/modules"
	"zuno/internal/s3store"
	"zuno/internal/security"
	"zuno/internal/sshcore"
	"zuno/internal/traffic"
	"zuno/internal/wsl"
)

// Server exposes the REST + WebSocket API for Zuno.
type Server struct {
	manager        *sshcore.Manager
	s3             *s3store.Store
	db             *dbmanager.Manager
	wsl            *wsl.Manager
	sandboxJobs    *modules.SandboxJobManager
	traffic        *traffic.Monitor
	allowedOrigins []string
	upgrader       websocket.Upgrader
}

// NewServer constructs an API Server.
func NewServer(manager *sshcore.Manager, s3 *s3store.Store, allowedOrigins []string) *Server {
	defaultDB, _ := dbmanager.NewManager("", nil, manager, true)
	s := &Server{
		manager:        manager,
		s3:             s3,
		db:             defaultDB,
		wsl:            wsl.NewManager(""),
		sandboxJobs:    modules.NewSandboxJobManager(),
		traffic:        traffic.NewMonitor(""),
		allowedOrigins: allowedOrigins,
	}
	s.upgrader = websocket.Upgrader{
		CheckOrigin: func(r *http.Request) bool {
			return security.IsOriginAllowed(r.Header.Get("Origin"), allowedOrigins)
		},
	}
	return s
}

// SetDBManager attaches a persistent Zuno Database Manager instance.
func (s *Server) SetDBManager(m *dbmanager.Manager) {
	if m != nil {
		if s.db != nil && s.db != m {
			s.db.Close()
		}
		s.db = m
	}
}

// SetWSLManager attaches a persistent WSL & Local Shell Manager instance.
func (s *Server) SetWSLManager(m *wsl.Manager) {
	if m != nil {
		s.wsl = m
	}
}

// SetTrafficMonitor attaches a shared persistent traffic.Monitor instance.
func (s *Server) SetTrafficMonitor(m *traffic.Monitor) {
	if m != nil {
		s.traffic = m
	}
}

// TrafficMonitor returns the active HTTP traffic monitor.
func (s *Server) TrafficMonitor() *traffic.Monitor {
	return s.traffic
}

// Routes registers all API endpoints on a ServeMux.
func (s *Server) Routes(mux *http.ServeMux) {
	mux.HandleFunc("/api/health", s.handleHealth)
	mux.HandleFunc("/api/mcp/info", s.handleMCPInfo)
	mux.HandleFunc("/api/traffic/snapshot", s.handleTrafficSnapshot)
	mux.HandleFunc("/api/traffic/alerts/ack", s.handleTrafficAckAlert)
	mux.HandleFunc("/api/traffic/clear", s.handleTrafficClear)
	mux.HandleFunc("/api/traffic/probe", s.handleTrafficProbe)
	mux.HandleFunc("/api/browser/status", s.handleBrowserStatus)
	mux.HandleFunc("/api/browser/open-external", s.handleBrowserOpenExternal)
	mux.HandleFunc("/api/browser/ws", s.handleBrowserWS)
	mux.HandleFunc("/api/sandbox/status", s.handleSandboxStatus)
	mux.HandleFunc("/api/sandbox/jobs", s.handleSandboxJobs)
	mux.HandleFunc("/api/sandbox/jobs/", s.handleSandboxJobByID)
	mux.HandleFunc("/api/servers", s.handleServers)
	mux.HandleFunc("/api/servers/", s.handleServerSubroutes)
	mux.HandleFunc("/api/s3/profiles", s.handleS3Profiles)
	mux.HandleFunc("/api/s3/profiles/", s.handleS3Subroutes)
	mux.HandleFunc("/api/db/profiles", s.handleDBProfiles)
	mux.HandleFunc("/api/db/profiles/test", s.handleDBTestConnection)
	mux.HandleFunc("/api/db/profiles/", s.handleDBSubroutes)
	mux.HandleFunc("/api/db/queries", s.handleDBQueries)
	mux.HandleFunc("/api/db/ai", s.handleDBAI)
	mux.HandleFunc("/api/db/audit", s.handleDBAudit)
	mux.HandleFunc("/api/db/monitor/ws", s.handleDBMonitorWS)
	mux.HandleFunc("/api/wsl/distros", s.handleWSLDistros)
	mux.HandleFunc("/api/wsl/distros/action", s.handleWSLDistroAction)
	mux.HandleFunc("/api/wsl/exec", s.handleWSLExec)
	mux.HandleFunc("/api/wsl/resources", s.handleWSLResources)
	mux.HandleFunc("/api/wsl/containers", s.handleWSLContainers)
	mux.HandleFunc("/api/wsl/files/list", s.handleWSLFilesList)
	mux.HandleFunc("/api/wsl/files/read", s.handleWSLFilesRead)
	mux.HandleFunc("/api/wsl/files/write", s.handleWSLFilesWrite)
	mux.HandleFunc("/api/wsl/profiles", s.handleWSLProfiles)
	mux.HandleFunc("/api/wsl/terminal", s.handleWSLTerminalWS)
}

type apiResponse struct {
	OK    bool   `json:"ok"`
	Data  any    `json:"data,omitempty"`
	Error string `json:"error,omitempty"`
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(apiResponse{OK: status < 400, Data: payload})
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(apiResponse{OK: false, Error: msg})
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "version": "2.0.0"})
}

func (s *Server) handleMCPInfo(w http.ResponseWriter, _ *http.Request) {
	exe, err := os.Executable()
	if err != nil {
		exe = "zuno"
	}
	exe = filepath.Clean(exe)
	writeJSON(w, http.StatusOK, map[string]any{
		"executable": exe,
		"tools":      mcp.Tools(),
		"geminiCli": map[string]any{
			"configPath": "~/.gemini/settings.json",
			"command":    "gemini",
			"snippet": map[string]any{
				"mcpServers": map[string]any{
					"zuno": map[string]any{
						"command": exe,
						"args":    []string{"mcp"},
					},
				},
			},
		},
		"opencodeCli": map[string]any{
			"configPath": "~/.config/opencode/opencode.json",
			"command":    "opencode",
			"snippet": map[string]any{
				"mcp": map[string]any{
					"zuno": map[string]any{
						"type":    "local",
						"command": []string{exe, "mcp"},
						"enabled": true,
					},
				},
			},
		},
	})
}

func (s *Server) handleServers(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, s.manager.ListProfiles())
	case http.MethodPost:
		var req sshcore.ServerProfile
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, "invalid JSON body")
			return
		}
		if strings.TrimSpace(req.Name) == "" || strings.TrimSpace(req.Host) == "" || strings.TrimSpace(req.Username) == "" {
			writeErr(w, http.StatusBadRequest, "name, host, and username are required")
			return
		}
		prof, err := s.manager.SaveProfile(req)
		if err != nil {
			writeErr(w, http.StatusInternalServerError, err.Error())
			return
		}
		writeJSON(w, http.StatusCreated, prof)
	default:
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleServerSubroutes(w http.ResponseWriter, r *http.Request) {
	rest := strings.TrimPrefix(r.URL.Path, "/api/servers/")
	parts := strings.SplitN(rest, "/", 2)
	id := parts[0]
	if id == "" {
		writeErr(w, http.StatusBadRequest, "missing server id")
		return
	}
	sub := ""
	if len(parts) == 2 {
		sub = parts[1]
	}

	switch sub {
	case "":
		switch r.Method {
		case http.MethodPut:
			var req sshcore.ServerProfile
			if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
				writeErr(w, http.StatusBadRequest, "invalid JSON body")
				return
			}
			req.ID = id
			if strings.TrimSpace(req.Name) == "" || strings.TrimSpace(req.Host) == "" || strings.TrimSpace(req.Username) == "" {
				writeErr(w, http.StatusBadRequest, "name, host, and username are required")
				return
			}
			prof, err := s.manager.SaveProfile(req)
			if err != nil {
				writeErr(w, http.StatusInternalServerError, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, prof)
			return
		case http.MethodDelete:
			if err := s.manager.DeleteProfile(id); err != nil {
				writeErr(w, http.StatusInternalServerError, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
			return
		default:
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
	case "connect":
		if r.Method != http.MethodPost {
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		sess, err := s.manager.Connect(id)
		if err != nil {
			var hkErr *sshcore.HostKeyUntrustedError
			if errors.As(err, &hkErr) {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusConflict)
				_ = json.NewEncoder(w).Encode(map[string]any{
					"ok":          false,
					"error":       hkErr.Error(),
					"fingerprint": hkErr.Fingerprint,
					"keyType":     hkErr.KeyType,
				})
				return
			}
			writeErr(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, sess.Profile())
	case "disconnect":
		if r.Method != http.MethodPost {
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		_ = s.manager.Disconnect(id)
		writeJSON(w, http.StatusOK, map[string]bool{"connected": false})
	case "terminal":
		s.handleTerminalWS(w, r, id)
	default:
		sess, err := s.manager.GetSession(id)
		if err != nil {
			writeErr(w, http.StatusPreconditionFailed, err.Error())
			return
		}
		s.dispatchModule(w, r, sess, sub)
	}
}

func (s *Server) dispatchModule(w http.ResponseWriter, r *http.Request, sess sshcore.Session, sub string) {
	if strings.HasPrefix(sub, "tunnel/") {
		s.handleTunnelProxy(w, r, sess, strings.TrimPrefix(sub, "tunnel/"))
		return
	}
	if sub == "files/upload" {
		s.handleFileUpload(w, r, sess)
		return
	}
	if sub == "files/download" {
		s.handleFileDownload(w, r, sess)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()

	switch sub {
	case "overview":
		ov, err := modules.GetOverview(ctx, sess)
		if err != nil {
			writeErr(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, ov)

	case "files/list":
		p := r.URL.Query().Get("path")
		entries, err := sess.SFTPList(p)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, entries)

	case "files/read":
		p := r.URL.Query().Get("path")
		data, err := sess.SFTPRead(p)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"path": p, "content": string(data)})

	case "files/write":
		if r.Method != http.MethodPost {
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		var body struct {
			Path    string `json:"path"`
			Content string `json:"content"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&body); err != nil {
			writeErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if err := sess.SFTPWrite(body.Path, []byte(body.Content)); err != nil {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"saved": true})

	case "files/mkdir":
		if r.Method != http.MethodPost {
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		var body struct {
			Path string `json:"path"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if err := sess.SFTPMkdir(body.Path); err != nil {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"created": true})

	case "files/rename":
		if r.Method != http.MethodPost {
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		var body struct {
			OldPath string `json:"oldPath"`
			NewPath string `json:"newPath"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 64<<10)).Decode(&body); err != nil {
			writeErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if err := sess.SFTPRename(body.OldPath, body.NewPath); err != nil {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"renamed": true})

	case "files/delete":
		if r.Method != http.MethodPost {
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		var body struct {
			Path string `json:"path"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeErr(w, http.StatusBadRequest, "invalid JSON")
			return
		}
		if err := sess.SFTPRemove(body.Path); err != nil {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})

	case "services":
		if r.Method == http.MethodGet {
			list, err := modules.ListServices(ctx, sess)
			if err != nil {
				writeErr(w, http.StatusBadGateway, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, list)
			return
		}
		if r.Method == http.MethodPost {
			var body struct {
				Unit   string `json:"unit"`
				Action string `json:"action"`
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				writeErr(w, http.StatusBadRequest, "invalid JSON")
				return
			}
			res, err := modules.ControlService(ctx, sess, body.Unit, body.Action)
			if err != nil {
				writeErr(w, http.StatusBadRequest, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, res)
			return
		}
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")

	case "docker":
		if r.Method == http.MethodGet {
			list, err := modules.ListContainers(ctx, sess)
			if err != nil {
				writeErr(w, http.StatusBadGateway, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, list)
			return
		}
		if r.Method == http.MethodPost {
			var body struct {
				ID     string `json:"id"`
				Action string `json:"action"`
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				writeErr(w, http.StatusBadRequest, "invalid JSON")
				return
			}
			res, err := modules.ControlContainer(ctx, sess, body.ID, body.Action)
			if err != nil {
				writeErr(w, http.StatusBadRequest, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, res)
			return
		}
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")

	case "logs":
		unit := r.URL.Query().Get("unit")
		lines, _ := strconv.Atoi(r.URL.Query().Get("lines"))
		out, err := modules.GetLogs(ctx, sess, unit, lines)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"logs": out})

	case "logs/errors":
		unit := r.URL.Query().Get("unit")
		lines, _ := strconv.Atoi(r.URL.Query().Get("lines"))
		report, err := modules.CheckLogErrors(ctx, sess, unit, lines)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, report)

	case "cron":
		if r.Method == http.MethodGet {
			lines, err := modules.GetCron(ctx, sess)
			if err != nil {
				writeErr(w, http.StatusBadGateway, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, lines)
			return
		}
		if r.Method == http.MethodPost {
			var body struct {
				Lines []string `json:"lines"`
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				writeErr(w, http.StatusBadRequest, "invalid JSON")
				return
			}
			if err := modules.SaveCron(ctx, sess, body.Lines); err != nil {
				writeErr(w, http.StatusBadRequest, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]bool{"saved": true})
			return
		}

	case "nginx":
		if r.Method == http.MethodGet {
			sites, err := modules.ListNginxSites(ctx, sess)
			if err != nil {
				writeErr(w, http.StatusBadGateway, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, sites)
			return
		}
		if r.Method == http.MethodPost {
			res, err := modules.TestNginx(ctx, sess)
			if err != nil {
				writeErr(w, http.StatusBadGateway, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, res)
			return
		}

	case "ports":
		list, err := modules.ListPorts(ctx, sess)
		if err != nil {
			writeErr(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, list)

	case "browser/proxy":
		s.handleBrowserProxy(w, r, sess)

	case "disk":
		list, err := modules.ListDisks(ctx, sess)
		if err != nil {
			writeErr(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, list)

	case "security":
		sum, err := modules.GetSecuritySummary(ctx, sess)
		if err != nil {
			writeErr(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, sum)

	case "sshkeys":
		if r.Method == http.MethodGet {
			keys, err := modules.ListSSHKeys(ctx, sess)
			if err != nil {
				writeErr(w, http.StatusBadGateway, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, keys)
			return
		}
		if r.Method == http.MethodPost {
			var body struct {
				Key string `json:"key"`
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				writeErr(w, http.StatusBadRequest, "invalid JSON")
				return
			}
			if err := modules.AddSSHKey(ctx, sess, body.Key); err != nil {
				writeErr(w, http.StatusBadRequest, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]bool{"added": true})
			return
		}
		if r.Method == http.MethodDelete {
			idx, err := strconv.Atoi(r.URL.Query().Get("index"))
			if err != nil {
				writeErr(w, http.StatusBadRequest, "invalid index")
				return
			}
			if err := modules.RemoveSSHKey(ctx, sess, idx); err != nil {
				writeErr(w, http.StatusBadRequest, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]bool{"removed": true})
			return
		}

	case "packages":
		list, err := modules.ListPackages(ctx, sess)
		if err != nil {
			writeErr(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, list)

	case "git":
		repo := r.URL.Query().Get("path")
		if r.Method == http.MethodGet {
			gs, err := modules.GetGitStatus(ctx, sess, repo)
			if err != nil {
				writeErr(w, http.StatusBadRequest, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, gs)
			return
		}
		if r.Method == http.MethodPost {
			var body struct {
				Path   string `json:"path"`
				Action string `json:"action"`
			}
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				writeErr(w, http.StatusBadRequest, "invalid JSON")
				return
			}
			res, err := modules.RunGitAction(ctx, sess, body.Path, body.Action)
			if err != nil {
				writeErr(w, http.StatusBadRequest, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, res)
			return
		}

	case "tasks":
		if r.Method == http.MethodGet {
			snap, err := modules.GetTaskManager(ctx, sess)
			if err != nil {
				writeErr(w, http.StatusBadGateway, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, snap)
			return
		}
		if r.Method == http.MethodPost {
			var body struct {
				PID    int    `json:"pid"`
				Signal string `json:"signal"`
			}
			if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body); err != nil {
				writeErr(w, http.StatusBadRequest, "invalid JSON")
				return
			}
			res, err := modules.SignalProcess(ctx, sess, body.PID, body.Signal)
			if err != nil {
				writeErr(w, http.StatusBadRequest, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, res)
			return
		}
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")

	case "traffic":
		sum, err := modules.GetVPSTraffic(ctx, sess)
		if err != nil {
			writeErr(w, http.StatusBadGateway, err.Error())
			return
		}
		if r.Method == http.MethodPost {
			imported := 0
			for _, e := range sum.Entries {
				s.traffic.Record(e)
				imported++
			}
			writeJSON(w, http.StatusOK, map[string]any{"summary": sum, "imported": imported})
			return
		}
		if r.Method == http.MethodGet {
			writeJSON(w, http.StatusOK, sum)
			return
		}
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")

	default:
		writeErr(w, http.StatusNotFound, "unknown module endpoint")
	}
}

func (s *Server) handleBrowserProxy(w http.ResponseWriter, r *http.Request, sess sshcore.Session) {
	rawTarget := r.URL.Query().Get("target")
	u, dialAddr, err := security.ValidateLoopbackTarget(rawTarget)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}

	transport := &http.Transport{
		DialContext: func(_ context.Context, _, _ string) (net.Conn, error) {
			return sess.DialTunnel(dialAddr)
		},
	}
	client := &http.Client{Transport: s.traffic.WrapTransport(transport), Timeout: 10 * time.Second}

	req, err := http.NewRequestWithContext(r.Context(), r.Method, u.String(), r.Body)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	resp, err := client.Do(req)
	if err != nil {
		writeErr(w, http.StatusBadGateway, "tunnel error: "+err.Error())
		return
	}
	defer resp.Body.Close()

	ct := resp.Header.Get("Content-Type")
	if ct != "" {
		w.Header().Set("Content-Type", ct)
	}
	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(w, io.LimitReader(resp.Body, 4<<20))
}

// handleTunnelProxy proxies HTTP and WebSocket traffic over an SSH direct-tcpip tunnel
// to 127.0.0.1:<port> while preserving subpaths for apps like code-server / code serve-web.
func (s *Server) handleTunnelProxy(w http.ResponseWriter, r *http.Request, sess sshcore.Session, rest string) {
	portStr, tail, _ := strings.Cut(rest, "/")
	port, err := strconv.Atoi(portStr)
	if err != nil || port < 1 || port > 65535 {
		writeErr(w, http.StatusBadRequest, "invalid tunnel port")
		return
	}
	dialAddr := fmt.Sprintf("127.0.0.1:%d", port)
	target := &url.URL{Scheme: "http", Host: dialAddr}

	proxy := httputil.NewSingleHostReverseProxy(target)
	proxy.Transport = s.traffic.WrapTransport(&http.Transport{
		DialContext: func(_ context.Context, _, _ string) (net.Conn, error) {
			return sess.DialTunnel(dialAddr)
		},
	})
	origDirector := proxy.Director
	proxy.Director = func(req *http.Request) {
		origDirector(req)
		req.Host = dialAddr
		req.URL.Path = "/" + tail
		req.URL.RawPath = ""
	}
	proxy.ErrorHandler = func(rw http.ResponseWriter, _ *http.Request, err error) {
		writeErr(rw, http.StatusBadGateway, "tunnel error: "+err.Error())
	}
	proxy.ServeHTTP(w, r)
}

func (s *Server) handleTerminalWS(w http.ResponseWriter, r *http.Request, id string) {
	sess, err := s.manager.GetSession(id)
	if err != nil {
		http.Error(w, err.Error(), http.StatusPreconditionFailed)
		return
	}
	ws, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer ws.Close()

	pty, err := sess.StartPTY(100, 30)
	if err != nil {
		_ = ws.WriteMessage(websocket.TextMessage, []byte("\r\nFailed to start PTY: "+err.Error()+"\r\n"))
		return
	}
	defer pty.Close()

	done := make(chan struct{})
	go func() {
		defer close(done)
		buf := make([]byte, 4096)
		for {
			n, err := pty.Read(buf)
			if n > 0 {
				if wErr := ws.WriteMessage(websocket.BinaryMessage, buf[:n]); wErr != nil {
					return
				}
			}
			if err != nil {
				return
			}
		}
	}()

	for {
		msgType, data, err := ws.ReadMessage()
		if err != nil {
			break
		}
		if msgType == websocket.TextMessage {
			var ctrl struct {
				Type string `json:"type"`
				Cols int    `json:"cols"`
				Rows int    `json:"rows"`
			}
			if json.Unmarshal(data, &ctrl) == nil && ctrl.Type == "resize" && ctrl.Cols > 0 && ctrl.Rows > 0 {
				_ = pty.Resize(ctrl.Cols, ctrl.Rows)
				continue
			}
		}
		if _, err := pty.Write(data); err != nil {
			break
		}
	}
	<-done
}

func (s *Server) handleBrowserStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	writeJSON(w, http.StatusOK, browser.GetStatus())
}

func (s *Server) handleBrowserOpenExternal(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var body struct {
		URL string `json:"url"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	if err := browser.OpenExternalWindow(body.URL); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"launched": true})
}

func (s *Server) handleBrowserWS(w http.ResponseWriter, r *http.Request) {
	ws, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer ws.Close()

	initialURL := r.URL.Query().Get("url")
	if initialURL == "" {
		initialURL = "https://duckduckgo.com"
	}

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	sess, err := browser.StartSession(ctx, initialURL)
	if err != nil {
		_ = ws.WriteJSON(browser.OutEvent{Type: "error", Error: err.Error()})
		return
	}
	defer sess.Close()

	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			select {
			case ev, ok := <-sess.Events():
				if !ok {
					return
				}
				if wErr := ws.WriteJSON(ev); wErr != nil {
					return
				}
			case <-ctx.Done():
				return
			}
		}
	}()

	for {
		var msg browser.ClientMsg
		if err := ws.ReadJSON(&msg); err != nil {
			break
		}
		sess.HandleClientMsg(msg)
	}
	cancel()
	<-done
}

func (s *Server) resolveSandboxRunner(target, serverID string) (modules.SandboxRunner, error) {
	switch target {
	case "windows":
		return modules.NewWindowsSandboxRunner(), nil
	case "", "vps":
		if strings.TrimSpace(serverID) == "" {
			return nil, errors.New("serverId is required for VPS Docker Sandbox")
		}
		sess, err := s.manager.GetSession(serverID)
		if err != nil {
			return nil, err
		}
		return modules.NewVPSSandboxRunner(sess), nil
	default:
		return nil, errors.New("invalid target: allowed vps or windows")
	}
}

func (s *Server) handleSandboxStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	target := r.URL.Query().Get("target")
	serverID := r.URL.Query().Get("serverId")
	runner, err := s.resolveSandboxRunner(target, serverID)
	if err != nil {
		writeErr(w, http.StatusPreconditionFailed, err.Error())
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	st, err := modules.GetSandboxStatus(ctx, runner)
	if err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleSandboxJobs(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var body struct {
		Target   string `json:"target"`
		ServerID string `json:"serverId"`
		Action   string `json:"action"`
		CLI      string `json:"cli"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	runner, err := s.resolveSandboxRunner(body.Target, body.ServerID)
	if err != nil {
		writeErr(w, http.StatusPreconditionFailed, err.Error())
		return
	}
	job, err := s.sandboxJobs.StartJob(runner, body.Action, body.CLI)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusAccepted, job)
}

func (s *Server) handleSandboxJobByID(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	id := strings.TrimPrefix(r.URL.Path, "/api/sandbox/jobs/")
	if id == "" {
		writeErr(w, http.StatusBadRequest, "missing job id")
		return
	}
	job, ok := s.sandboxJobs.Get(id)
	if !ok {
		writeErr(w, http.StatusNotFound, "sandbox job not found")
		return
	}
	writeJSON(w, http.StatusOK, job)
}

func (s *Server) handleS3Profiles(w http.ResponseWriter, r *http.Request) {
	if s.s3 == nil {
		writeErr(w, http.StatusServiceUnavailable, "S3 store not initialized")
		return
	}
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, s.s3.List())
	case http.MethodPost:
		var req s3store.S3Profile
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, "invalid JSON body")
			return
		}
		prof, err := s.s3.Upsert(req)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusCreated, prof)
	default:
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleS3Subroutes(w http.ResponseWriter, r *http.Request) {
	if s.s3 == nil {
		writeErr(w, http.StatusServiceUnavailable, "S3 store not initialized")
		return
	}
	rest := strings.TrimPrefix(r.URL.Path, "/api/s3/profiles/")
	parts := strings.SplitN(rest, "/", 2)
	id := parts[0]
	if id == "" {
		writeErr(w, http.StatusBadRequest, "missing S3 profile id")
		return
	}
	sub := ""
	if len(parts) == 2 {
		sub = parts[1]
	}

	ctx, cancel := context.WithTimeout(r.Context(), 25*time.Second)
	defer cancel()

	switch sub {
	case "":
		if r.Method == http.MethodDelete {
			if err := s.s3.Delete(id); err != nil {
				writeErr(w, http.StatusInternalServerError, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
			return
		}
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
	case "test":
		if r.Method != http.MethodPost {
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		if err := s.s3.TestConnection(ctx, id); err != nil {
			writeErr(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"connected": true})
	case "objects":
		prefix := r.URL.Query().Get("prefix")
		list, err := s.s3.ListObjects(ctx, id, prefix)
		if err != nil {
			writeErr(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, list)
	case "object":
		switch r.Method {
		case http.MethodGet:
			key := r.URL.Query().Get("key")
			data, err := s.s3.GetObject(ctx, id, key)
			if err != nil {
				writeErr(w, http.StatusBadGateway, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]string{"key": key, "content": string(data)})
		case http.MethodPost:
			var body struct {
				Key     string `json:"key"`
				Content string `json:"content"`
			}
			if err := json.NewDecoder(io.LimitReader(r.Body, 5<<20)).Decode(&body); err != nil {
				writeErr(w, http.StatusBadRequest, "invalid JSON")
				return
			}
			if err := s.s3.PutObject(ctx, id, body.Key, []byte(body.Content)); err != nil {
				writeErr(w, http.StatusBadGateway, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]bool{"saved": true})
		case http.MethodDelete:
			key := r.URL.Query().Get("key")
			if err := s.s3.DeleteObject(ctx, id, key); err != nil {
				writeErr(w, http.StatusBadGateway, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
		default:
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		}
	default:
		writeErr(w, http.StatusNotFound, "unknown S3 endpoint")
	}
}

func (s *Server) handleTrafficSnapshot(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	snap := s.traffic.Snapshot(traffic.Filter{
		Direction: q.Get("direction"),
		Method:    q.Get("method"),
		Status:    q.Get("status"),
		Query:     q.Get("query"),
		Limit:     limit,
	})
	writeJSON(w, http.StatusOK, snap)
}

func (s *Server) handleTrafficAckAlert(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var body struct {
		ID string `json:"id"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&body); err != nil || strings.TrimSpace(body.ID) == "" {
		writeErr(w, http.StatusBadRequest, "alert id is required")
		return
	}
	acked := s.traffic.AcknowledgeAlert(strings.TrimSpace(body.ID))
	writeJSON(w, http.StatusOK, map[string]int{"acknowledged": acked})
}

func (s *Server) handleTrafficClear(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var body struct {
		ClearHistory bool `json:"clearHistory"`
	}
	_ = json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&body)
	s.traffic.ClearEntries(body.ClearHistory)
	writeJSON(w, http.StatusOK, map[string]bool{"cleared": true})
}

func (s *Server) handleTrafficProbe(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var body struct {
		Method  string `json:"method"`
		URL     string `json:"url"`
		Payload string `json:"payload"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON")
		return
	}
	targetURL, err := security.ValidateInternetURL(body.URL)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	method := strings.ToUpper(strings.TrimSpace(body.Method))
	switch method {
	case "", "GET":
		method = http.MethodGet
	case "HEAD", "POST":
	default:
		writeErr(w, http.StatusBadRequest, "allowed probe methods: GET, HEAD, POST")
		return
	}

	var reqBody io.Reader
	if method == http.MethodPost && body.Payload != "" {
		reqBody = strings.NewReader(body.Payload)
	}
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, targetURL, reqBody)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	req.Header.Set("User-Agent", "Zuno-TrafficMonitor/2.8")

	start := time.Now()
	client := &http.Client{
		Timeout:   12 * time.Second,
		Transport: s.traffic.WrapTransport(http.DefaultTransport),
	}
	resp, err := client.Do(req)
	if err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	defer resp.Body.Close()
	respBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))

	writeJSON(w, http.StatusOK, map[string]any{
		"url":        targetURL,
		"statusCode": resp.StatusCode,
		"protocol":   resp.Proto,
		"durationMs": time.Since(start).Milliseconds(),
		"bytes":      len(respBytes),
	})
}

func sanitizeDispositionName(name string) string {
	replacer := strings.NewReplacer(`"`, "", `\`, "_", "\r", "", "\n", "")
	clean := strings.TrimSpace(replacer.Replace(name))
	if clean == "" || clean == "/" || clean == "." {
		return "download"
	}
	return clean
}

func (s *Server) handleFileUpload(w http.ResponseWriter, r *http.Request, sess sshcore.Session) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	rawPath := r.URL.Query().Get("path")
	clean, err := security.ValidatePOSIXPath(rawPath)
	if err != nil || clean == "/" {
		writeErr(w, http.StatusBadRequest, "invalid upload destination path")
		return
	}
	written, err := sess.SFTPUploadStream(clean, r.Body)
	if err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"path": clean,
		"size": written,
	})
}

func (s *Server) handleFileDownload(w http.ResponseWriter, r *http.Request, sess sshcore.Session) {
	if r.Method != http.MethodGet {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	rawPath := r.URL.Query().Get("path")
	entry, err := sess.SFTPStat(rawPath)
	if err != nil {
		writeErr(w, http.StatusNotFound, err.Error())
		return
	}

	if !entry.IsDir {
		fname := sanitizeDispositionName(entry.Name)
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, fname))
		if entry.Size > 0 {
			w.Header().Set("Content-Length", strconv.FormatInt(entry.Size, 10))
		}
		w.WriteHeader(http.StatusOK)
		_, _ = sess.SFTPDownloadStream(entry.Path, w)
		return
	}

	// Stream directory as a ZIP archive preserving relative folder hierarchy
	zipName := sanitizeDispositionName(entry.Name) + ".zip"
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, zipName))
	w.WriteHeader(http.StatusOK)

	zw := zip.NewWriter(w)
	defer zw.Close()

	var walkDir func(currPath, relPrefix string, depth int)
	walkDir = func(currPath, relPrefix string, depth int) {
		if depth > 16 {
			return
		}
		children, err := sess.SFTPList(currPath)
		if err != nil {
			return
		}
		if len(children) == 0 && relPrefix != "" {
			_, _ = zw.Create(relPrefix + "/")
			return
		}
		for _, ch := range children {
			rel := ch.Name
			if relPrefix != "" {
				rel = path.Join(relPrefix, ch.Name)
			}
			if ch.IsDir {
				walkDir(ch.Path, rel, depth+1)
				continue
			}
			fw, err := zw.Create(rel)
			if err != nil {
				continue
			}
			_, _ = sess.SFTPDownloadStream(ch.Path, fw)
		}
	}
	walkDir(entry.Path, entry.Name, 0)
}
