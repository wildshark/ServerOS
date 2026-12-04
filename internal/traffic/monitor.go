package traffic

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptrace"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

const (
	maxEntries       = 600
	maxAlerts        = 200
	maxHistoryBucket = 120
	maxBodyPreview   = 1536
	maxLogFileSize   = 5 << 20 // 5 MB
)

var (
	secretFieldRe = regexp.MustCompile(`(?i)"(password|privateKey|passphrase|secretAccessKey|token|secret)"\s*:\s*"[^"]*"`)
	suspiciousPatterns = []struct {
		pattern  string
		category string
		severity string
	}{
		{"../", "Path Traversal", "high"},
		{"..\\", "Path Traversal", "high"},
		{"%2e%2e", "Path Traversal", "high"},
		{"/etc/passwd", "Sensitive File Probe", "critical"},
		{"/etc/shadow", "Sensitive File Probe", "critical"},
		{"<script", "XSS Payload", "high"},
		{"javascript:", "XSS Payload", "high"},
		{"union select", "SQL Injection", "critical"},
		{"union%20select", "SQL Injection", "critical"},
		{"' or 1=1", "SQL Injection", "high"},
		{"; rm -rf", "Command Injection", "critical"},
		{"| sh", "Command Injection", "high"},
		{"$(whoami)", "Command Injection", "high"},
		{"169.254.169.254", "Cloud Metadata SSRF", "critical"},
		{"file://", "Forbidden Scheme Probe", "high"},
	}
)

// Entry represents a single captured incoming, outgoing, or VPS HTTP transaction.
type Entry struct {
	ID          string            `json:"id"`
	Timestamp   string            `json:"timestamp"`
	Direction   string            `json:"direction"` // "incoming" | "outgoing" | "vps"
	Method      string            `json:"method"`
	URL         string            `json:"url"`
	Protocol    string            `json:"protocol"`
	SourceIP    string            `json:"sourceIp"`
	DestIP      string            `json:"destIp"`
	StatusCode  int               `json:"statusCode"`
	DurationMs  int64             `json:"durationMs"`
	BytesIn     int64             `json:"bytesIn"`
	BytesOut    int64             `json:"bytesOut"`
	ReqHeaders  map[string]string `json:"reqHeaders,omitempty"`
	RespHeaders map[string]string `json:"respHeaders,omitempty"`
	ReqPreview  string            `json:"reqPreview,omitempty"`
	RespPreview string            `json:"respPreview,omitempty"`
	UserAgent   string            `json:"userAgent,omitempty"`
	Suspicious  bool              `json:"suspicious"`
	AlertReason string            `json:"alertReason,omitempty"`
}

// Alert represents a security or performance anomaly raised by the traffic monitor.
type Alert struct {
	ID           string `json:"id"`
	Timestamp    string `json:"timestamp"`
	Severity     string `json:"severity"` // "critical" | "high" | "medium" | "low"
	Category     string `json:"category"`
	Direction    string `json:"direction"`
	SourceIP     string `json:"sourceIp"`
	DestIP       string `json:"destIp"`
	Method       string `json:"method"`
	Target       string `json:"target"`
	Description  string `json:"description"`
	Acknowledged bool   `json:"acknowledged"`
}

// HistoryBucket aggregates minute-level HTTP traffic telemetry for historical reporting.
type HistoryBucket struct {
	Bucket         string  `json:"bucket"`
	Requests       int     `json:"requests"`
	Incoming       int     `json:"incoming"`
	Outgoing       int     `json:"outgoing"`
	Errors4xx      int     `json:"errors4xx"`
	Errors5xx      int     `json:"errors5xx"`
	Suspicious     int     `json:"suspicious"`
	BytesIn        int64   `json:"bytesIn"`
	BytesOut       int64   `json:"bytesOut"`
	TotalLatencyMs int64   `json:"totalLatencyMs"`
	AvgLatencyMs   float64 `json:"avgLatencyMs"`
}

// EndpointStat summarizes traffic volume and latency for an endpoint or host.
type EndpointStat struct {
	Target string  `json:"target"`
	Count  int     `json:"count"`
	Errors int     `json:"errors"`
	AvgMs  float64 `json:"avgMs"`
	Bytes  int64   `json:"bytes"`
}

// IPStat summarizes traffic volume and errors by IP address.
type IPStat struct {
	IP       string `json:"ip"`
	Requests int    `json:"requests"`
	Bytes    int64  `json:"bytes"`
	Errors   int    `json:"errors"`
}

// Analytics bundles real-time aggregates and historical series.
type Analytics struct {
	TotalRequests int            `json:"totalRequests"`
	IncomingCount int            `json:"incomingCount"`
	OutgoingCount int            `json:"outgoingCount"`
	VPSCount      int            `json:"vpsCount"`
	ActiveAlerts  int            `json:"activeAlerts"`
	TotalBytesIn  int64          `json:"totalBytesIn"`
	TotalBytesOut int64          `json:"totalBytesOut"`
	AvgLatencyMs  float64        `json:"avgLatencyMs"`
	P95LatencyMs  int64          `json:"p95LatencyMs"`
	Status2xx     int            `json:"status2xx"`
	Status3xx     int            `json:"status3xx"`
	Status4xx     int            `json:"status4xx"`
	Status5xx     int            `json:"status5xx"`
	Protocols     map[string]int `json:"protocols"`
	TopEndpoints  []EndpointStat `json:"topEndpoints"`
	TopSourceIPs  []IPStat       `json:"topSourceIps"`
	TopDestIPs    []IPStat       `json:"topDestIps"`
	History       []HistoryBucket `json:"history"`
}

// Filter controls querying captured entries.
type Filter struct {
	Direction  string
	Method     string
	Status     string // "2xx" | "3xx" | "4xx" | "5xx" | "suspicious"
	Query      string
	Limit      int
}

// Snapshot bundles filtered entries, active alerts, and analytics in a single API response.
type Snapshot struct {
	Entries   []Entry   `json:"entries"`
	Alerts    []Alert   `json:"alerts"`
	Analytics Analytics `json:"analytics"`
}

type ipBurstWindow struct {
	windowStart time.Time
	reqCount    int
	errCount    int
	alertedReq  bool
	alertedErr  bool
}

// Monitor records, analyzes, alerts on, and persists incoming and outgoing HTTP traffic.
type Monitor struct {
	mu          sync.RWMutex
	seq         int64
	alertSeq    int64
	entries     []Entry
	alerts      []Alert
	history     []HistoryBucket
	bursts      map[string]*ipBurstWindow
	dataDir     string
	historyPath string
	logPath     string
}

// NewMonitor creates a Monitor backed by optional persistence in dataDir.
func NewMonitor(dataDir string) *Monitor {
	m := &Monitor{
		entries: make([]Entry, 0, 128),
		alerts:  make([]Alert, 0, 32),
		history: make([]HistoryBucket, 0, 64),
		bursts:  make(map[string]*ipBurstWindow),
		dataDir: dataDir,
	}
	if dataDir != "" {
		_ = os.MkdirAll(dataDir, 0700)
		m.historyPath = filepath.Join(dataDir, "traffic_history.json")
		m.logPath = filepath.Join(dataDir, "traffic.log")
		m.loadHistory()
	}
	return m
}

func (m *Monitor) loadHistory() {
	if m.historyPath == "" {
		return
	}
	raw, err := os.ReadFile(m.historyPath)
	if err != nil {
		return
	}
	var loaded []HistoryBucket
	if json.Unmarshal(raw, &loaded) == nil && len(loaded) > 0 {
		if len(loaded) > maxHistoryBucket {
			loaded = loaded[len(loaded)-maxHistoryBucket:]
		}
		m.history = loaded
	}
}

func (m *Monitor) saveHistoryLocked() {
	if m.historyPath == "" {
		return
	}
	raw, err := json.Marshal(m.history)
	if err != nil {
		return
	}
	_ = os.WriteFile(m.historyPath, raw, 0600)
}

func (m *Monitor) appendAuditLog(e Entry) {
	if m.logPath == "" {
		return
	}
	if st, err := os.Stat(m.logPath); err == nil && st.Size() > maxLogFileSize {
		_ = os.Rename(m.logPath, m.logPath+".1")
	}
	f, err := os.OpenFile(m.logPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if err != nil {
		return
	}
	defer f.Close()
	line, err := json.Marshal(map[string]any{
		"id":         e.ID,
		"ts":         e.Timestamp,
		"dir":        e.Direction,
		"method":     e.Method,
		"url":        e.URL,
		"proto":      e.Protocol,
		"src":        e.SourceIP,
		"dst":        e.DestIP,
		"status":     e.StatusCode,
		"ms":         e.DurationMs,
		"in":         e.BytesIn,
		"out":        e.BytesOut,
		"suspicious": e.Suspicious,
		"alert":      e.AlertReason,
	})
	if err == nil {
		_, _ = f.Write(append(line, '\n'))
	}
}

// RedactHeaders copies HTTP headers while masking sensitive authentication/cookie values.
func RedactHeaders(h http.Header) map[string]string {
	if len(h) == 0 {
		return nil
	}
	out := make(map[string]string, len(h))
	for k, vals := range h {
		low := strings.ToLower(k)
		switch low {
		case "authorization", "proxy-authorization", "cookie", "set-cookie", "x-api-key", "x-amz-security-token":
			out[k] = "[REDACTED]"
		default:
			out[k] = strings.Join(vals, ", ")
		}
	}
	return out
}

// SanitizePreview truncates a body snippet and masks credential fields.
func SanitizePreview(b []byte) string {
	if len(b) == 0 {
		return ""
	}
	if len(b) > maxBodyPreview {
		b = b[:maxBodyPreview]
	}
	// Avoid binary garbage in UI preview
	for _, c := range b {
		if c == 0 {
			return fmt.Sprintf("[binary %d bytes]", len(b))
		}
	}
	s := secretFieldRe.ReplaceAllString(string(b), `"$1":"[REDACTED]"`)
	return strings.TrimSpace(s)
}

// Record inspects an Entry for suspicious patterns/anomalies, stores it, updates history, and logs it.
func (m *Monitor) Record(e Entry) Entry {
	now := time.Now().UTC()
	if e.Timestamp == "" {
		e.Timestamp = now.Format(time.RFC3339)
	}
	if e.Protocol == "" {
		e.Protocol = "HTTP/1.1"
	}

	m.mu.Lock()
	m.seq++
	e.ID = fmt.Sprintf("trf-%d-%d", now.UnixMilli(), m.seq)

	m.evaluateAnomaliesLocked(&e, now)

	m.entries = append(m.entries, e)
	if len(m.entries) > maxEntries {
		m.entries = m.entries[len(m.entries)-maxEntries:]
	}

	bucketKey := now.Format("2006-01-02 15:04")
	var b *HistoryBucket
	if len(m.history) > 0 && m.history[len(m.history)-1].Bucket == bucketKey {
		b = &m.history[len(m.history)-1]
	} else {
		m.history = append(m.history, HistoryBucket{Bucket: bucketKey})
		if len(m.history) > maxHistoryBucket {
			m.history = m.history[len(m.history)-maxHistoryBucket:]
		}
		b = &m.history[len(m.history)-1]
	}
	b.Requests++
	if e.Direction == "outgoing" {
		b.Outgoing++
	} else {
		b.Incoming++
	}
	if e.StatusCode >= 400 && e.StatusCode < 500 {
		b.Errors4xx++
	} else if e.StatusCode >= 500 {
		b.Errors5xx++
	}
	if e.Suspicious {
		b.Suspicious++
	}
	b.BytesIn += e.BytesIn
	b.BytesOut += e.BytesOut
	b.TotalLatencyMs += e.DurationMs
	b.AvgLatencyMs = float64(b.TotalLatencyMs) / float64(b.Requests)

	if b.Requests%5 == 1 || e.Suspicious {
		m.saveHistoryLocked()
	}
	m.mu.Unlock()

	m.appendAuditLog(e)
	return e
}

func (m *Monitor) evaluateAnomaliesLocked(e *Entry, now time.Time) {
	combined := strings.ToLower(e.URL + " " + e.ReqPreview)
	for _, pat := range suspiciousPatterns {
		if strings.Contains(combined, pat.pattern) {
			e.Suspicious = true
			e.AlertReason = pat.category
			m.pushAlertLocked(Alert{
				Timestamp:   e.Timestamp,
				Severity:    pat.severity,
				Category:    pat.category,
				Direction:   e.Direction,
				SourceIP:    e.SourceIP,
				DestIP:      e.DestIP,
				Method:      e.Method,
				Target:      e.URL,
				Description: fmt.Sprintf("Detected %s pattern (%q) in %s %s from %s", pat.category, pat.pattern, e.Method, truncateStr(e.URL, 80), e.SourceIP),
			})
			break
		}
	}

	// Track per-IP burst & error rates (60s tumbling window)
	if e.SourceIP != "" {
		win, ok := m.bursts[e.SourceIP]
		if !ok || now.Sub(win.windowStart) > 60*time.Second {
			win = &ipBurstWindow{windowStart: now}
			m.bursts[e.SourceIP] = win
		}
		win.reqCount++
		if e.StatusCode == http.StatusUnauthorized || e.StatusCode == http.StatusForbidden || e.StatusCode == http.StatusTooManyRequests || (e.StatusCode >= 400 && e.StatusCode < 500) {
			win.errCount++
		}
		if win.errCount >= 8 && !win.alertedErr {
			win.alertedErr = true
			e.Suspicious = true
			if e.AlertReason == "" {
				e.AlertReason = "High 4xx Error Burst"
			}
			m.pushAlertLocked(Alert{
				Timestamp:   e.Timestamp,
				Severity:    "high",
				Category:    "High 4xx / Auth Failure Burst",
				Direction:   e.Direction,
				SourceIP:    e.SourceIP,
				DestIP:      e.DestIP,
				Method:      e.Method,
				Target:      e.URL,
				Description: fmt.Sprintf("Source IP %s triggered %d client/auth errors within 60s", e.SourceIP, win.errCount),
			})
		}
		if win.reqCount >= 120 && !win.alertedReq {
			win.alertedReq = true
			m.pushAlertLocked(Alert{
				Timestamp:   e.Timestamp,
				Severity:    "medium",
				Category:    "High Request Rate Spike",
				Direction:   e.Direction,
				SourceIP:    e.SourceIP,
				DestIP:      e.DestIP,
				Method:      e.Method,
				Target:      e.URL,
				Description: fmt.Sprintf("High traffic rate (%d req/min) observed from %s", win.reqCount, e.SourceIP),
			})
		}
	}

	// Server 5xx error alert
	if e.StatusCode >= 500 && !e.Suspicious {
		m.pushAlertLocked(Alert{
			Timestamp:   e.Timestamp,
			Severity:    "medium",
			Category:    "Upstream / Server 5xx Error",
			Direction:   e.Direction,
			SourceIP:    e.SourceIP,
			DestIP:      e.DestIP,
			Method:      e.Method,
			Target:      e.URL,
			Description: fmt.Sprintf("%s %s returned HTTP %d (%d ms)", e.Method, truncateStr(e.URL, 80), e.StatusCode, e.DurationMs),
		})
	}

	// High latency alert (> 2500 ms, excluding long-lived WebSocket tunnels)
	if e.Protocol != "WS" && e.DurationMs > 2500 {
		m.pushAlertLocked(Alert{
			Timestamp:   e.Timestamp,
			Severity:    "low",
			Category:    "High Response Latency",
			Direction:   e.Direction,
			SourceIP:    e.SourceIP,
			DestIP:      e.DestIP,
			Method:      e.Method,
			Target:      e.URL,
			Description: fmt.Sprintf("Slow response (%d ms) on %s %s", e.DurationMs, e.Method, truncateStr(e.URL, 80)),
		})
	}
}

func (m *Monitor) pushAlertLocked(a Alert) {
	m.alertSeq++
	a.ID = fmt.Sprintf("alt-%d-%d", time.Now().UnixMilli(), m.alertSeq)
	m.alerts = append([]Alert{a}, m.alerts...)
	if len(m.alerts) > maxAlerts {
		m.alerts = m.alerts[:maxAlerts]
	}
}

// AcknowledgeAlert marks a single alert (or all alerts when id == "all") as acknowledged.
func (m *Monitor) AcknowledgeAlert(id string) int {
	m.mu.Lock()
	defer m.mu.Unlock()
	count := 0
	for i := range m.alerts {
		if id == "all" || m.alerts[i].ID == id {
			if !m.alerts[i].Acknowledged {
				m.alerts[i].Acknowledged = true
				count++
			}
		}
	}
	return count
}

// ClearEntries clears in-memory entries (keeping persisted historical buckets unless clearHistory is true).
func (m *Monitor) ClearEntries(clearHistory bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.entries = m.entries[:0]
	if clearHistory {
		m.history = m.history[:0]
		m.alerts = m.alerts[:0]
		m.saveHistoryLocked()
	}
}

// Snapshot computes analytics and returns filtered entries (newest first) and alerts.
func (m *Monitor) Snapshot(f Filter) Snapshot {
	m.mu.RLock()
	defer m.mu.RUnlock()

	limit := f.Limit
	if limit <= 0 || limit > maxEntries {
		limit = 200
	}
	q := strings.ToLower(strings.TrimSpace(f.Query))
	dir := strings.ToLower(strings.TrimSpace(f.Direction))
	method := strings.ToUpper(strings.TrimSpace(f.Method))
	statusClass := strings.ToLower(strings.TrimSpace(f.Status))

	filtered := make([]Entry, 0, min(limit, len(m.entries)))
	for i := len(m.entries) - 1; i >= 0; i-- {
		e := m.entries[i]
		if dir != "" && dir != "all" && e.Direction != dir {
			continue
		}
		if method != "" && method != "ALL" && e.Method != method {
			continue
		}
		switch statusClass {
		case "2xx":
			if e.StatusCode < 200 || e.StatusCode >= 300 {
				continue
			}
		case "3xx":
			if e.StatusCode < 300 || e.StatusCode >= 400 {
				continue
			}
		case "4xx":
			if e.StatusCode < 400 || e.StatusCode >= 500 {
				continue
			}
		case "5xx":
			if e.StatusCode < 500 {
				continue
			}
		case "suspicious":
			if !e.Suspicious {
				continue
			}
		}
		if q != "" {
			hay := strings.ToLower(e.URL + " " + e.SourceIP + " " + e.DestIP + " " + e.Protocol + " " + e.AlertReason + " " + e.UserAgent)
			if !strings.Contains(hay, q) {
				continue
			}
		}
		filtered = append(filtered, e)
		if len(filtered) >= limit {
			break
		}
	}

	an := m.computeAnalyticsLocked()
	alertsCopy := make([]Alert, len(m.alerts))
	copy(alertsCopy, m.alerts)

	return Snapshot{
		Entries:   filtered,
		Alerts:    alertsCopy,
		Analytics: an,
	}
}

func (m *Monitor) computeAnalyticsLocked() Analytics {
	an := Analytics{
		Protocols: make(map[string]int),
		History:   make([]HistoryBucket, len(m.history)),
	}
	copy(an.History, m.history)

	for _, a := range m.alerts {
		if !a.Acknowledged {
			an.ActiveAlerts++
		}
	}

	type epAcc struct {
		count  int
		errors int
		latSum int64
		bytes  int64
	}
	epMap := make(map[string]*epAcc)
	srcMap := make(map[string]*IPStat)
	dstMap := make(map[string]*IPStat)
	latencies := make([]int64, 0, len(m.entries))
	var latSum int64

	for _, e := range m.entries {
		an.TotalRequests++
		switch e.Direction {
		case "outgoing":
			an.OutgoingCount++
		case "vps":
			an.VPSCount++
		default:
			an.IncomingCount++
		}
		an.TotalBytesIn += e.BytesIn
		an.TotalBytesOut += e.BytesOut
		an.Protocols[e.Protocol]++

		switch {
		case e.StatusCode >= 200 && e.StatusCode < 300:
			an.Status2xx++
		case e.StatusCode >= 300 && e.StatusCode < 400:
			an.Status3xx++
		case e.StatusCode >= 400 && e.StatusCode < 500:
			an.Status4xx++
		case e.StatusCode >= 500:
			an.Status5xx++
		}

		if e.Protocol != "WS" {
			latencies = append(latencies, e.DurationMs)
			latSum += e.DurationMs
		}

		epKey := normalizeEndpointKey(e.URL)
		acc := epMap[epKey]
		if acc == nil {
			acc = &epAcc{}
			epMap[epKey] = acc
		}
		acc.count++
		if e.StatusCode >= 400 {
			acc.errors++
		}
		acc.latSum += e.DurationMs
		acc.bytes += e.BytesIn + e.BytesOut

		if e.SourceIP != "" {
			st := srcMap[e.SourceIP]
			if st == nil {
				st = &IPStat{IP: e.SourceIP}
				srcMap[e.SourceIP] = st
			}
			st.Requests++
			st.Bytes += e.BytesIn + e.BytesOut
			if e.StatusCode >= 400 {
				st.Errors++
			}
		}
		if e.DestIP != "" {
			st := dstMap[e.DestIP]
			if st == nil {
				st = &IPStat{IP: e.DestIP}
				dstMap[e.DestIP] = st
			}
			st.Requests++
			st.Bytes += e.BytesIn + e.BytesOut
			if e.StatusCode >= 400 {
				st.Errors++
			}
		}
	}

	if len(latencies) > 0 {
		an.AvgLatencyMs = float64(latSum) / float64(len(latencies))
		sort.Slice(latencies, func(i, j int) bool { return latencies[i] < latencies[j] })
		idx := int(float64(len(latencies)-1) * 0.95)
		an.P95LatencyMs = latencies[idx]
	}

	for k, v := range epMap {
		an.TopEndpoints = append(an.TopEndpoints, EndpointStat{
			Target: k,
			Count:  v.count,
			Errors: v.errors,
			AvgMs:  float64(v.latSum) / float64(max(1, v.count)),
			Bytes:  v.bytes,
		})
	}
	sort.Slice(an.TopEndpoints, func(i, j int) bool { return an.TopEndpoints[i].Count > an.TopEndpoints[j].Count })
	if len(an.TopEndpoints) > 8 {
		an.TopEndpoints = an.TopEndpoints[:8]
	}

	for _, v := range srcMap {
		an.TopSourceIPs = append(an.TopSourceIPs, *v)
	}
	sort.Slice(an.TopSourceIPs, func(i, j int) bool { return an.TopSourceIPs[i].Requests > an.TopSourceIPs[j].Requests })
	if len(an.TopSourceIPs) > 8 {
		an.TopSourceIPs = an.TopSourceIPs[:8]
	}

	for _, v := range dstMap {
		an.TopDestIPs = append(an.TopDestIPs, *v)
	}
	sort.Slice(an.TopDestIPs, func(i, j int) bool { return an.TopDestIPs[i].Requests > an.TopDestIPs[j].Requests })
	if len(an.TopDestIPs) > 8 {
		an.TopDestIPs = an.TopDestIPs[:8]
	}

	return an
}

func normalizeEndpointKey(raw string) string {
	if u, err := url.Parse(raw); err == nil && u.Host != "" {
		return u.Scheme + "://" + u.Host + u.Path
	}
	if idx := strings.IndexByte(raw, '?'); idx >= 0 {
		return raw[:idx]
	}
	return raw
}

func truncateStr(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "..."
}

// Middleware captures incoming HTTP and WebSocket requests while preserving Hijacker & Flusher.
func (m *Monitor) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Skip internal traffic-monitor polling & static bundle assets to avoid feedback noise
		p := r.URL.Path
		if strings.HasPrefix(p, "/api/traffic/") || strings.HasPrefix(p, "/assets/") {
			next.ServeHTTP(w, r)
			return
		}

		start := time.Now()
		var reqPreview []byte
		var reqBytes int64
		if r.Body != nil && !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
			if strings.HasSuffix(p, "/files/upload") {
				r.Body = &countingReadCloser{
					Reader: r.Body,
					Closer: r.Body,
					count:  &reqBytes,
				}
			} else {
				buf, err := io.ReadAll(io.LimitReader(r.Body, maxBodyPreview))
				if err == nil {
					reqPreview = buf
					reqBytes = int64(len(buf))
					r.Body = &countingReadCloser{
						Reader: io.MultiReader(bytes.NewReader(buf), r.Body),
						Closer: r.Body,
						count:  &reqBytes,
					}
				}
			}
		}
		if r.ContentLength > reqBytes {
			reqBytes = r.ContentLength
		}

		rec := &recordingResponseWriter{
			ResponseWriter: w,
			statusCode:     http.StatusOK,
		}
		next.ServeHTTP(rec, r)

		proto := r.Proto
		if rec.hijacked || strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
			proto = "WS"
		}

		srcIP := extractClientIP(r)
		dstIP := r.Host
		if localAddr, ok := r.Context().Value(http.LocalAddrContextKey).(net.Addr); ok && localAddr != nil {
			dstIP = localAddr.String()
		}

		m.Record(Entry{
			Timestamp:   start.UTC().Format(time.RFC3339),
			Direction:   "incoming",
			Method:      r.Method,
			URL:         r.URL.RequestURI(),
			Protocol:    proto,
			SourceIP:    srcIP,
			DestIP:      dstIP,
			StatusCode:  rec.statusCode,
			DurationMs:  time.Since(start).Milliseconds(),
			BytesIn:     reqBytes,
			BytesOut:    rec.bytesWritten,
			ReqHeaders:  RedactHeaders(r.Header),
			RespHeaders: RedactHeaders(rec.Header()),
			ReqPreview:  SanitizePreview(reqPreview),
			RespPreview: SanitizePreview(rec.preview.Bytes()),
			UserAgent:   r.UserAgent(),
		})
	})
}

func extractClientIP(r *http.Request) string {
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		first, _, _ := strings.Cut(xff, ",")
		return strings.TrimSpace(first)
	}
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		return host
	}
	return r.RemoteAddr
}

type countingReadCloser struct {
	io.Reader
	io.Closer
	count *int64
}

func (c *countingReadCloser) Read(p []byte) (int, error) {
	n, err := c.Reader.Read(p)
	if n > 0 {
		*c.count += int64(n)
	}
	return n, err
}

type recordingResponseWriter struct {
	http.ResponseWriter
	statusCode   int
	wroteHeader  bool
	hijacked     bool
	bytesWritten int64
	preview      bytes.Buffer
}

func (w *recordingResponseWriter) WriteHeader(code int) {
	if !w.wroteHeader {
		w.statusCode = code
		w.wroteHeader = true
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *recordingResponseWriter) Write(b []byte) (int, error) {
	if !w.wroteHeader {
		w.wroteHeader = true
	}
	if rem := maxBodyPreview - w.preview.Len(); rem > 0 {
		if len(b) <= rem {
			_, _ = w.preview.Write(b)
		} else {
			_, _ = w.preview.Write(b[:rem])
		}
	}
	n, err := w.ResponseWriter.Write(b)
	w.bytesWritten += int64(n)
	return n, err
}

func (w *recordingResponseWriter) Flush() {
	if fl, ok := w.ResponseWriter.(http.Flusher); ok {
		fl.Flush()
	}
}

func (w *recordingResponseWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	hj, ok := w.ResponseWriter.(http.Hijacker)
	if !ok {
		return nil, nil, errors.New("underlying ResponseWriter does not support hijacking")
	}
	w.hijacked = true
	if !w.wroteHeader {
		w.statusCode = http.StatusSwitchingProtocols
		w.wroteHeader = true
	}
	return hj.Hijack()
}

// WrapTransport instruments an outgoing http.RoundTripper to capture outgoing HTTP/HTTPS/Tunnel requests.
func (m *Monitor) WrapTransport(base http.RoundTripper) http.RoundTripper {
	if base == nil {
		base = http.DefaultTransport
	}
	return roundTripperFunc(func(req *http.Request) (*http.Response, error) {
		start := time.Now()
		var srcAddr, dstAddr string
		trace := &httptrace.ClientTrace{
			GotConn: func(info httptrace.GotConnInfo) {
				if info.Conn != nil {
					if la := info.Conn.LocalAddr(); la != nil {
						srcAddr = la.String()
					}
					if ra := info.Conn.RemoteAddr(); ra != nil {
						dstAddr = ra.String()
					}
				}
			},
		}
		tracedReq := req.WithContext(httptrace.WithClientTrace(req.Context(), trace))

		var reqPreview []byte
		var bytesIn int64
		if tracedReq.Body != nil {
			buf, err := io.ReadAll(io.LimitReader(tracedReq.Body, maxBodyPreview))
			if err == nil {
				reqPreview = buf
				bytesIn = int64(len(buf))
				orig := tracedReq.Body
				tracedReq.Body = &countingReadCloser{
					Reader: io.MultiReader(bytes.NewReader(buf), orig),
					Closer: orig,
					count:  &bytesIn,
				}
			}
		}
		if tracedReq.ContentLength > bytesIn {
			bytesIn = tracedReq.ContentLength
		}

		resp, err := base.RoundTrip(tracedReq)
		if dstAddr == "" && req.URL != nil {
			dstAddr = req.URL.Host
		}
		if srcAddr == "" {
			srcAddr = "127.0.0.1"
		}

		if err != nil {
			m.Record(Entry{
				Timestamp:  start.UTC().Format(time.RFC3339),
				Direction:  "outgoing",
				Method:     req.Method,
				URL:        req.URL.String(),
				Protocol:   strings.ToUpper(req.URL.Scheme),
				SourceIP:   stripPortIfIP(srcAddr),
				DestIP:     dstAddr,
				StatusCode: http.StatusBadGateway,
				DurationMs: time.Since(start).Milliseconds(),
				BytesIn:    bytesIn,
				ReqHeaders: RedactHeaders(req.Header),
				ReqPreview: SanitizePreview(reqPreview),
			})
			return nil, err
		}

		if resp.StatusCode == http.StatusSwitchingProtocols {
			m.Record(Entry{
				Timestamp:   start.UTC().Format(time.RFC3339),
				Direction:   "outgoing",
				Method:      req.Method,
				URL:         req.URL.String(),
				Protocol:    "WS",
				SourceIP:    stripPortIfIP(srcAddr),
				DestIP:      dstAddr,
				StatusCode:  resp.StatusCode,
				DurationMs:  time.Since(start).Milliseconds(),
				BytesIn:     bytesIn,
				ReqHeaders:  RedactHeaders(req.Header),
				RespHeaders: RedactHeaders(resp.Header),
				UserAgent:   req.UserAgent(),
			})
			return resp, nil
		}

		resp.Body = &monitoredRespBody{
			ReadCloser: resp.Body,
			onFinish: func(bytesOut int64, preview []byte) {
				proto := resp.Proto
				if strings.EqualFold(req.URL.Scheme, "https") && proto == "HTTP/1.1" {
					proto = "HTTPS/1.1"
				}
				m.Record(Entry{
					Timestamp:   start.UTC().Format(time.RFC3339),
					Direction:   "outgoing",
					Method:      req.Method,
					URL:         req.URL.String(),
					Protocol:    proto,
					SourceIP:    stripPortIfIP(srcAddr),
					DestIP:      dstAddr,
					StatusCode:  resp.StatusCode,
					DurationMs:  time.Since(start).Milliseconds(),
					BytesIn:     bytesIn,
					BytesOut:    bytesOut,
					ReqHeaders:  RedactHeaders(req.Header),
					RespHeaders: RedactHeaders(resp.Header),
					ReqPreview:  SanitizePreview(reqPreview),
					RespPreview: SanitizePreview(preview),
					UserAgent:   req.UserAgent(),
				})
			},
		}
		return resp, nil
	})
}

func stripPortIfIP(addr string) string {
	if h, _, err := net.SplitHostPort(addr); err == nil && h != "" {
		return h
	}
	return addr
}

type roundTripperFunc func(*http.Request) (*http.Response, error)

func (f roundTripperFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

type monitoredRespBody struct {
	io.ReadCloser
	bytesOut int64
	preview  bytes.Buffer
	once     sync.Once
	onFinish func(bytesOut int64, preview []byte)
}

func (b *monitoredRespBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	if n > 0 {
		b.bytesOut += int64(n)
		if rem := maxBodyPreview - b.preview.Len(); rem > 0 {
			if n <= rem {
				_, _ = b.preview.Write(p[:n])
			} else {
				_, _ = b.preview.Write(p[:rem])
			}
		}
	}
	if err == io.EOF {
		b.finish()
	}
	return n, err
}

func (b *monitoredRespBody) Close() error {
	err := b.ReadCloser.Close()
	b.finish()
	return err
}

func (b *monitoredRespBody) finish() {
	b.once.Do(func() {
		if b.onFinish != nil {
			b.onFinish(b.bytesOut, b.preview.Bytes())
		}
	})
}
