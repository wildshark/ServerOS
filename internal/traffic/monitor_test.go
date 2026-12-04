package traffic

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestTrafficMonitorIncomingOutgoingAlertsAndPersistence(t *testing.T) {
	dir := t.TempDir()
	mon := NewMonitor(dir)

	// 1. Incoming handler wrapped in Middleware
	mux := http.NewServeMux()
	mux.HandleFunc("/api/login", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-Fail") == "1" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Set-Cookie", "sid=super-secret-cookie")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true}`))
	})
	wrapped := mon.Middleware(mux)

	// Normal incoming POST with sensitive header & body field
	req := httptest.NewRequest(http.MethodPost, "/api/login", strings.NewReader(`{"username":"admin","password":"my-secret-password"}`))
	req.Header.Set("Authorization", "Bearer top-secret-jwt")
	req.RemoteAddr = "10.24.1.50:54321"
	rec := httptest.NewRecorder()
	wrapped.ServeHTTP(rec, req)

	snap := mon.Snapshot(Filter{})
	if len(snap.Entries) != 1 {
		t.Fatalf("expected 1 entry, got %d", len(snap.Entries))
	}
	e0 := snap.Entries[0]
	if e0.Direction != "incoming" || e0.SourceIP != "10.24.1.50" || e0.StatusCode != 200 {
		t.Fatalf("unexpected incoming entry: %+v", e0)
	}
	if e0.ReqHeaders["Authorization"] != "[REDACTED]" || e0.RespHeaders["Set-Cookie"] != "[REDACTED]" {
		t.Fatalf("expected sensitive headers redacted: req=%v resp=%v", e0.ReqHeaders, e0.RespHeaders)
	}
	if strings.Contains(e0.ReqPreview, "my-secret-password") || !strings.Contains(e0.ReqPreview, "[REDACTED]") {
		t.Fatalf("expected password redacted in preview, got: %s", e0.ReqPreview)
	}

	// 2. Suspicious incoming request (path traversal / sensitive file probe)
	badReq := httptest.NewRequest(http.MethodGet, "/api/files/read?path=../../etc/passwd", nil)
	badReq.RemoteAddr = "185.220.101.44:40112"
	wrapped.ServeHTTP(httptest.NewRecorder(), badReq)

	suspSnap := mon.Snapshot(Filter{Status: "suspicious"})
	if len(suspSnap.Entries) != 1 || !suspSnap.Entries[0].Suspicious {
		t.Fatalf("expected 1 suspicious entry, got %+v", suspSnap.Entries)
	}
	if suspSnap.Analytics.ActiveAlerts < 1 {
		t.Fatalf("expected active security alert, got %d", suspSnap.Analytics.ActiveAlerts)
	}

	// 3. Burst 401 errors from attacker IP triggers burst alert
	for i := 0; i < 8; i++ {
		r := httptest.NewRequest(http.MethodPost, "/api/login", nil)
		r.Header.Set("X-Fail", "1")
		r.RemoteAddr = "198.51.100.77:51000"
		wrapped.ServeHTTP(httptest.NewRecorder(), r)
	}
	afterBurst := mon.Snapshot(Filter{})
	foundBurst := false
	for _, a := range afterBurst.Alerts {
		if strings.Contains(a.Category, "Burst") && a.SourceIP == "198.51.100.77" {
			foundBurst = true
			break
		}
	}
	if !foundBurst {
		t.Fatalf("expected burst alert for 198.51.100.77, alerts=%+v", afterBurst.Alerts)
	}

	// 4. Outgoing HTTP request via WrapTransport
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"upstream":"healthy"}`))
	}))
	defer upstream.Close()

	client := &http.Client{Transport: mon.WrapTransport(http.DefaultTransport)}
	resp, err := client.Get(upstream.URL + "/healthz")
	if err != nil {
		t.Fatalf("outgoing GET failed: %v", err)
	}
	_, _ = io.ReadAll(resp.Body)
	_ = resp.Body.Close()

	outSnap := mon.Snapshot(Filter{Direction: "outgoing"})
	if len(outSnap.Entries) != 1 || outSnap.Entries[0].StatusCode != 200 || outSnap.Entries[0].BytesOut == 0 {
		t.Fatalf("unexpected outgoing entry: %+v", outSnap.Entries)
	}

	// 5. Acknowledge alerts & verify persistence files created
	acked := mon.AcknowledgeAlert("all")
	if acked == 0 {
		t.Fatal("expected alerts to be acknowledged")
	}
	if _, err := os.Stat(filepath.Join(dir, "traffic_history.json")); err != nil {
		t.Fatalf("expected traffic_history.json to be written: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "traffic.log")); err != nil {
		t.Fatalf("expected traffic.log to be written: %v", err)
	}

	// Reload monitor from disk and confirm historical buckets persisted
	mon2 := NewMonitor(dir)
	if len(mon2.Snapshot(Filter{}).Analytics.History) == 0 {
		t.Fatal("expected historical buckets to reload from disk")
	}
}
