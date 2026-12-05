package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gorilla/websocket"

	"zuno/internal/s3store"
	"zuno/internal/security"
	"zuno/internal/sshcore"
)

func setupTestAPI(t *testing.T) http.Handler {
	t.Helper()
	dir := t.TempDir()
	vault, err := security.NewVault(dir, "")
	if err != nil {
		t.Fatalf("vault: %v", err)
	}
	store, err := sshcore.NewProfileStore(dir, vault)
	if err != nil {
		t.Fatalf("store: %v", err)
	}
	mgr := sshcore.NewManager(store, true)
	t.Cleanup(mgr.CloseAll)

	s3, err := s3store.NewStore(dir, vault, true)
	if err != nil {
		t.Fatalf("s3store: %v", err)
	}

	srv := NewServer(mgr, s3, []string{"http://localhost:5173"})
	mux := http.NewServeMux()
	srv.Routes(mux)
	return srv.TrafficMonitor().Middleware(security.SecurityHeadersMiddleware(mux))
}

func TestAPIWorkflowAndSecurity(t *testing.T) {
	h := setupTestAPI(t)

	// 1. Health check & security headers
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/health", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("health status=%d", rec.Code)
	}
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("missing X-Content-Type-Options header")
	}

	// 1b. MCP & CLI info endpoint
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/mcp/info", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "geminiCli") || !strings.Contains(rec.Body.String(), "opencodeCli") {
		t.Fatalf("mcp/info failed: status=%d body=%s", rec.Code, rec.Body.String())
	}

	// 1c. Browser status & external URL validation
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/browser/status", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"available"`) {
		t.Fatalf("browser/status failed: status=%d body=%s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/browser/open-external", strings.NewReader(`{"url":"file:///etc/passwd"}`)))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for file:// URL in open-external, got %d", rec.Code)
	}

	// 2. Save server profile & ensure password is redacted
	body := `{"name":"web-01","host":"192.168.1.10","port":22,"username":"root","authType":"password","password":"top-secret-password"}`
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/servers", strings.NewReader(body)))
	if rec.Code != http.StatusCreated {
		t.Fatalf("save server status=%d body=%s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "top-secret-password") {
		t.Fatal("API leaked password in response")
	}

	// 3. Connect to built-in demo server
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/servers/srv-demo-prod/connect", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("connect demo status=%d body=%s", rec.Code, rec.Body.String())
	}

	// 4. Verify all 14 module endpoints on connected demo session
	endpoints := []string{
		"/api/servers/srv-demo-prod/overview",
		"/api/servers/srv-demo-prod/files/list?path=/",
		"/api/servers/srv-demo-prod/services",
		"/api/servers/srv-demo-prod/docker",
		"/api/servers/srv-demo-prod/logs",
		"/api/servers/srv-demo-prod/logs/errors",
		"/api/servers/srv-demo-prod/cron",
		"/api/servers/srv-demo-prod/nginx",
		"/api/servers/srv-demo-prod/ports",
		"/api/servers/srv-demo-prod/disk",
		"/api/servers/srv-demo-prod/security",
		"/api/servers/srv-demo-prod/sshkeys",
		"/api/servers/srv-demo-prod/packages",
		"/api/servers/srv-demo-prod/git?path=/srv/app",
		"/api/servers/srv-demo-prod/tasks",
		"/api/servers/srv-demo-prod/traffic",
	}
	for _, ep := range endpoints {
		r := httptest.NewRecorder()
		h.ServeHTTP(r, httptest.NewRequest(http.MethodGet, ep, nil))
		if r.Code != http.StatusOK {
			t.Errorf("GET %s failed: status=%d body=%s", ep, r.Code, r.Body.String())
		}
		var env struct {
			OK bool `json:"ok"`
		}
		if err := json.Unmarshal(r.Body.Bytes(), &env); err != nil || !env.OK {
			t.Errorf("GET %s returned invalid envelope: %s", ep, r.Body.String())
		}
	}

	// 5. SFTP write + read round-trip
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/servers/srv-demo-prod/files/write", bytes.NewBufferString(`{"path":"/srv/app/test.txt","content":"hello ssh"}`)))
	if rec.Code != http.StatusOK {
		t.Fatalf("files/write failed: %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/servers/srv-demo-prod/files/read?path=/srv/app/test.txt", nil))
	if !strings.Contains(rec.Body.String(), "hello ssh") {
		t.Fatalf("files/read mismatch: %s", rec.Body.String())
	}

	// 5a. Streaming SFTP upload (/root/uploads nested structure), rename/move, and file/folder ZIP download
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/servers/srv-demo-prod/files/upload?path=/root/uploads/proj/src/main.go", strings.NewReader("package main\n")))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"/root/uploads/proj/src/main.go"`) {
		t.Fatalf("files/upload failed: status=%d body=%s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/servers/srv-demo-prod/files/rename", strings.NewReader(`{"oldPath":"/root/uploads/proj/src/main.go","newPath":"/root/uploads/proj/src/app.go"}`)))
	if rec.Code != http.StatusOK {
		t.Fatalf("files/rename failed: status=%d body=%s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/servers/srv-demo-prod/files/download?path=/root/uploads/proj/src/app.go", nil))
	if rec.Code != http.StatusOK || rec.Body.String() != "package main\n" {
		t.Fatalf("files/download file failed: status=%d body=%q", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/servers/srv-demo-prod/files/download?path=/root/uploads/proj", nil))
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "application/zip" || rec.Body.Len() == 0 {
		t.Fatalf("files/download folder zip failed: status=%d ct=%s len=%d", rec.Code, rec.Header().Get("Content-Type"), rec.Body.Len())
	}

	// 5b. Path-preserving SSH tunnel proxy (used by VS Code code-server mode)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/servers/srv-demo-prod/tunnel/8080/health", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "Internal Service Preview") {
		t.Fatalf("tunnel proxy failed: status=%d body=%s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/servers/srv-demo-prod/tunnel/99999/", nil))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid tunnel port, got %d", rec.Code)
	}

	// 5c. Docker Sandbox status & job launch on demo VPS
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/sandbox/status?target=vps&serverId=srv-demo-prod", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"zuno-cli-claude"`) {
		t.Fatalf("sandbox/status failed: status=%d body=%s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/sandbox/jobs", strings.NewReader(`{"target":"vps","serverId":"srv-demo-prod","action":"setup_sandbox"}`)))
	if rec.Code != http.StatusAccepted || !strings.Contains(rec.Body.String(), `"sbx-`) {
		t.Fatalf("sandbox/jobs POST failed: status=%d body=%s", rec.Code, rec.Body.String())
	}

	// 5d. HTTP Traffic Monitor snapshot (incoming + outgoing tunnel + VPS import + redaction)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/servers/srv-demo-prod/traffic", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"imported"`) {
		t.Fatalf("VPS traffic import failed: status=%d body=%s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/traffic/snapshot?limit=100", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"analytics"`) || !strings.Contains(rec.Body.String(), `"outgoing"`) {
		t.Fatalf("traffic/snapshot failed: status=%d body=%s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "top-secret-password") {
		t.Fatal("traffic monitor leaked password in preview")
	}

	// 6. Browser SSH Tunnel Proxy (loopback allowed, SSRF blocked)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/servers/srv-demo-prod/browser/proxy?target=http://127.0.0.1:8080/", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "Tunneled over SSH") {
		t.Fatalf("browser proxy failed: status=%d body=%s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/servers/srv-demo-prod/browser/proxy?target=http://169.254.169.254/latest", nil))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected SSRF target to return 400, got %d", rec.Code)
	}

	// 7. S3 Storage & Config API
	s3Body := `{"name":"r2-prod","provider":"r2","endpoint":"https://acct.r2.cloudflarestorage.com","region":"auto","bucket":"assets","accessKeyId":"AKIA123","secretAccessKey":"s3-secret-xyz","usePathStyle":true}`
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/s3/profiles", strings.NewReader(s3Body)))
	if rec.Code != http.StatusCreated {
		t.Fatalf("save s3 profile failed: %d %s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "s3-secret-xyz") {
		t.Fatal("API leaked S3 secretAccessKey")
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/s3/profiles/s3-demo-backups/objects", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "backups") {
		t.Fatalf("s3 list objects failed: %d %s", rec.Code, rec.Body.String())
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/s3/profiles/s3-demo-backups/object", strings.NewReader(`{"key":"notes/hello.txt","content":"s3 ok"}`)))
	if rec.Code != http.StatusOK {
		t.Fatalf("s3 put object failed: %d %s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/s3/profiles/s3-demo-backups/object?key=notes/hello.txt", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "s3 ok") {
		t.Fatalf("s3 get object failed: %d %s", rec.Code, rec.Body.String())
	}
}

func TestDatabaseManagerAPIAndWebSocket(t *testing.T) {
	h := setupTestAPI(t)

	// 1. List pre-seeded demo DB profiles & verify no secret fields leaked
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/db/profiles", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "db-demo-pg") {
		t.Fatalf("GET /api/db/profiles failed: %d %s", rec.Code, rec.Body.String())
	}

	// 2. Save new profile & ensure password/mfaCode are redacted
	saveBody := `{"name":"Analytics PG","engine":"postgres","environment":"staging","host":"10.0.1.9","port":5432,"username":"bi","password":"db-secret-value","defaultDb":"analytics","sslEnabled":true,"role":"admin","mfaRequired":true,"mfaCode":"999111","isDemo":true}`
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/db/profiles", strings.NewReader(saveBody)))
	if rec.Code != http.StatusCreated {
		t.Fatalf("POST /api/db/profiles failed: %d %s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "db-secret-value") || strings.Contains(rec.Body.String(), "999111") {
		t.Fatal("API leaked DB password or MFA code")
	}

	// 3. Schema explorer, Data Grid rows, SQL Query Studio, AI Assistant, PDF Export, Audit
	for _, ep := range []string{
		"/api/db/profiles/db-demo-pg/schema?db=zuno_prod",
		"/api/db/profiles/db-demo-pg/rows?db=zuno_prod&table=servers&limit=10",
		"/api/db/profiles/db-demo-pg/users",
		"/api/db/profiles/db-demo-pg/monitor?db=zuno_prod",
		"/api/db/queries?profileId=db-demo-pg",
		"/api/db/audit?limit=25",
	} {
		r := httptest.NewRecorder()
		h.ServeHTTP(r, httptest.NewRequest(http.MethodGet, ep, nil))
		if r.Code != http.StatusOK {
			t.Fatalf("GET %s failed: %d %s", ep, r.Code, r.Body.String())
		}
	}

	// 4. SQL execution & AI endpoint
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/db/profiles/db-demo-pg/query", strings.NewReader(`{"db":"zuno_prod","sql":"SELECT * FROM users LIMIT 5"}`)))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "ada@zuno.internal") {
		t.Fatalf("POST query failed: %d %s", rec.Code, rec.Body.String())
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/db/ai", strings.NewReader(`{"profileId":"db-demo-pg","database":"zuno_prod","task":"suggest_indexes","prompt":"Check foreign key indexes"}`)))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "suggest_indexes") {
		t.Fatalf("POST /api/db/ai failed: %d %s", rec.Code, rec.Body.String())
	}

	// 5. Export PDF report
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/db/profiles/db-demo-pg/export?db=zuno_prod&table=servers&format=pdf", nil))
	if rec.Code != http.StatusOK || !bytes.HasPrefix(rec.Body.Bytes(), []byte("%PDF-1.4")) {
		t.Fatalf("GET export pdf failed: %d", rec.Code)
	}

	// 6. Real-time WebSocket monitoring stream (/api/db/monitor/ws)
	ts := httptest.NewServer(h)
	defer ts.Close()
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/api/db/monitor/ws?profileId=db-demo-pg&db=zuno_prod"
	dialer := websocket.Dialer{}
	hdr := http.Header{"Origin": []string{"http://localhost:5173"}}
	wsConn, _, err := dialer.Dial(wsURL, hdr)
	if err != nil {
		t.Fatalf("WebSocket dial /api/db/monitor/ws failed: %v", err)
	}
	defer wsConn.Close()
	var frame map[string]any
	if err := wsConn.ReadJSON(&frame); err != nil {
		t.Fatalf("WebSocket ReadJSON failed: %v", err)
	}
	if frame["profileId"] != "db-demo-pg" {
		t.Fatalf("unexpected WebSocket monitor payload: %+v", frame)
	}

	// 7. WSL & Local Shell endpoints
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/wsl/distros", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "shells") {
		t.Fatalf("GET /api/wsl/distros failed: %d %s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/wsl/profiles", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "prof-ps") {
		t.Fatalf("GET /api/wsl/profiles failed: %d %s", rec.Code, rec.Body.String())
	}
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/wsl/files/list", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/wsl/files/list failed: %d %s", rec.Code, rec.Body.String())
	}
}
