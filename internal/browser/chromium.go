package browser

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"

	"zuno/internal/security"
)

var devToolsRe = regexp.MustCompile(`DevTools listening on (ws://[^\s]+)`)

// Status describes the detected local Chromium-based browser engine.
type Status struct {
	Available bool   `json:"available"`
	Engine    string `json:"engine"`
	Path      string `json:"path,omitempty"`
	Error     string `json:"error,omitempty"`
}

// FindChromiumBinary locates Chrome, Chromium, or Edge on the host.
func FindChromiumBinary() (string, string, error) {
	if custom := strings.TrimSpace(os.Getenv("ZUNO_CHROMIUM_PATH")); custom != "" {
		if _, err := os.Stat(custom); err == nil {
			return custom, inferEngineName(custom), nil
		}
	}

	pathCandidates := []string{"google-chrome", "chromium", "chromium-browser", "chrome", "msedge"}
	for _, name := range pathCandidates {
		if p, err := exec.LookPath(name); err == nil {
			return p, inferEngineName(p), nil
		}
	}

	var fixed []string
	switch runtime.GOOS {
	case "windows":
		localApp := os.Getenv("LOCALAPPDATA")
		fixed = []string{
			`C:\Program Files\Google\Chrome\Application\chrome.exe`,
			`C:\Program Files (x86)\Google\Chrome\Application\chrome.exe`,
			filepath.Join(localApp, `Google\Chrome\Application\chrome.exe`),
			`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`,
			`C:\Program Files\Microsoft\Edge\Application\msedge.exe`,
			`C:\Program Files\Chromium\Application\chrome.exe`,
		}
	case "darwin":
		fixed = []string{
			"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
			"/Applications/Chromium.app/Contents/MacOS/Chromium",
			"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
		}
	default:
		fixed = []string{
			"/usr/bin/google-chrome",
			"/usr/bin/chromium",
			"/usr/bin/chromium-browser",
			"/snap/bin/chromium",
			"/usr/bin/microsoft-edge",
		}
	}

	for _, p := range fixed {
		if p == "" {
			continue
		}
		if _, err := os.Stat(p); err == nil {
			return p, inferEngineName(p), nil
		}
	}

	return "", "", errors.New("no Chromium, Google Chrome, or Microsoft Edge binary found (set ZUNO_CHROMIUM_PATH)")
}

func inferEngineName(p string) string {
	low := strings.ToLower(filepath.Base(p))
	switch {
	case strings.Contains(low, "msedge") || strings.Contains(strings.ToLower(p), "edge"):
		return "Microsoft Edge (Chromium)"
	case strings.Contains(low, "chromium"):
		return "Chromium"
	default:
		return "Google Chrome (Chromium)"
	}
}

// GetStatus returns availability and engine info for the local Chromium binary.
func GetStatus() Status {
	p, eng, err := FindChromiumBinary()
	if err != nil {
		return Status{Available: false, Error: err.Error()}
	}
	return Status{Available: true, Engine: eng, Path: p}
}

// OpenExternalWindow launches a native Chromium app window for the given URL.
func OpenExternalWindow(rawURL string) error {
	target, err := security.ValidateInternetURL(rawURL)
	if err != nil {
		return err
	}
	bin, _, err := FindChromiumBinary()
	if err != nil {
		return err
	}
	cmd := exec.Command(bin, "--new-window", "--app="+target)
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("launch Chromium window: %w", err)
	}
	go func() { _ = cmd.Wait() }()
	return nil
}

// OutEvent is sent from ChromiumSession to the frontend WebSocket client.
type OutEvent struct {
	Type    string `json:"type"`
	Data    string `json:"data,omitempty"`
	URL     string `json:"url,omitempty"`
	Title   string `json:"title,omitempty"`
	Engine  string `json:"engine,omitempty"`
	Loading bool   `json:"loading,omitempty"`
	Width   int    `json:"width,omitempty"`
	Height  int    `json:"height,omitempty"`
	Error   string `json:"error,omitempty"`
}

// ClientMsg is sent from the frontend WebSocket client to ChromiumSession.
type ClientMsg struct {
	Type    string  `json:"type"`
	URL     string  `json:"url,omitempty"`
	Action  string  `json:"action,omitempty"`
	X       float64 `json:"x,omitempty"`
	Y       float64 `json:"y,omitempty"`
	DeltaX  float64 `json:"deltaX,omitempty"`
	DeltaY  float64 `json:"deltaY,omitempty"`
	Button  string  `json:"button,omitempty"`
	Key     string  `json:"key,omitempty"`
	Code    string  `json:"code,omitempty"`
	Text    string  `json:"text,omitempty"`
	KeyCode int     `json:"keyCode,omitempty"`
	Width   int     `json:"width,omitempty"`
	Height  int     `json:"height,omitempty"`
}

// Session manages a headless Chromium process and its CDP WebSocket connection.
type Session struct {
	engine  string
	cmd     *exec.Cmd
	userDir string
	cdp     *websocket.Conn
	cdpMu   sync.Mutex
	nextID  atomic.Int64

	pendingMu sync.Mutex
	pending   map[int64]chan json.RawMessage

	events chan OutEvent
	closed atomic.Bool
	done   chan struct{}
}

// StartSession launches headless Chromium and attaches to its primary page target via CDP.
func StartSession(ctx context.Context, initialURL string) (*Session, error) {
	bin, engine, err := FindChromiumBinary()
	if err != nil {
		return nil, err
	}

	userDir, err := os.MkdirTemp("", "zuno-chromium-*")
	if err != nil {
		return nil, fmt.Errorf("create chromium profile dir: %w", err)
	}

	args := []string{
		"--headless=new",
		"--remote-debugging-port=0",
		"--user-data-dir=" + userDir,
		"--no-first-run",
		"--no-default-browser-check",
		"--disable-background-networking",
		"--disable-sync",
		"--window-size=1280,800",
		"about:blank",
	}

	cmd := exec.Command(bin, args...)
	stderr, err := cmd.StderrPipe()
	if err != nil {
		_ = os.RemoveAll(userDir)
		return nil, fmt.Errorf("chromium stderr pipe: %w", err)
	}
	cmd.Stdout = io.Discard

	if err := cmd.Start(); err != nil {
		_ = os.RemoveAll(userDir)
		return nil, fmt.Errorf("start chromium: %w", err)
	}

	wsDevToolsURL, err := waitForDevToolsURL(ctx, stderr, 10*time.Second)
	if err != nil {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		_ = os.RemoveAll(userDir)
		return nil, err
	}

	pageWS, err := findPageWSURL(ctx, wsDevToolsURL)
	if err != nil {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		_ = os.RemoveAll(userDir)
		return nil, err
	}

	cdpConn, _, err := websocket.DefaultDialer.DialContext(ctx, pageWS, nil)
	if err != nil {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		_ = os.RemoveAll(userDir)
		return nil, fmt.Errorf("dial CDP page: %w", err)
	}

	s := &Session{
		engine:  engine,
		cmd:     cmd,
		userDir: userDir,
		cdp:     cdpConn,
		pending: make(map[int64]chan json.RawMessage),
		events:  make(chan OutEvent, 32),
		done:    make(chan struct{}),
	}

	go s.readCDPLoop()
	go func() {
		_ = cmd.Wait()
		_ = s.Close()
	}()

	_, _ = s.callCDP("Page.enable", map[string]any{})
	_, _ = s.callCDP("Emulation.setDeviceMetricsOverride", map[string]any{
		"width":             1280,
		"height":            800,
		"deviceScaleFactor": 1,
		"mobile":            false,
	})
	_, _ = s.callCDP("Page.startScreencast", map[string]any{
		"format":        "jpeg",
		"quality":       78,
		"maxWidth":      1280,
		"maxHeight":     800,
		"everyNthFrame": 1,
	})

	s.emit(OutEvent{Type: "ready", Engine: engine})

	if strings.TrimSpace(initialURL) != "" {
		if valid, err := security.ValidateInternetURL(initialURL); err == nil {
			s.emit(OutEvent{Type: "loading", Loading: true, URL: valid})
			_, _ = s.callCDP("Page.navigate", map[string]any{"url": valid})
		}
	}

	return s, nil
}

func waitForDevToolsURL(ctx context.Context, r io.Reader, timeout time.Duration) (string, error) {
	ch := make(chan string, 1)
	go func() {
		sc := bufio.NewScanner(r)
		for sc.Scan() {
			line := sc.Text()
			if m := devToolsRe.FindStringSubmatch(line); len(m) == 2 {
				select {
				case ch <- m[1]:
				default:
				}
				// Drain remaining stderr so child doesn't block
			}
		}
	}()

	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case u := <-ch:
		return u, nil
	case <-timer.C:
		return "", errors.New("timed out waiting for Chromium DevTools endpoint")
	case <-ctx.Done():
		return "", ctx.Err()
	}
}

func findPageWSURL(ctx context.Context, devToolsWS string) (string, error) {
	u, err := url.Parse(devToolsWS)
	if err != nil {
		return "", err
	}
	listURL := fmt.Sprintf("http://%s/json/list", u.Host)
	client := &http.Client{Timeout: 3 * time.Second}

	for attempt := 0; attempt < 15; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, listURL, nil)
		if err != nil {
			return "", err
		}
		resp, err := client.Do(req)
		if err == nil {
			var targets []struct {
				Type                 string `json:"type"`
				WebSocketDebuggerURL string `json:"webSocketDebuggerUrl"`
			}
			_ = json.NewDecoder(resp.Body).Decode(&targets)
			_ = resp.Body.Close()
			for _, t := range targets {
				if t.Type == "page" && t.WebSocketDebuggerURL != "" {
					return t.WebSocketDebuggerURL, nil
				}
			}
		}
		select {
		case <-ctx.Done():
			return "", ctx.Err()
		case <-time.After(150 * time.Millisecond):
		}
	}
	return "", errors.New("no Chromium page target found")
}

// Events returns the channel of outbound browser events.
func (s *Session) Events() <-chan OutEvent {
	return s.events
}

func (s *Session) emit(ev OutEvent) {
	if s.closed.Load() {
		return
	}
	select {
	case s.events <- ev:
	default:
		// Drop oldest frame if consumer is slower than screencast rate
		if ev.Type == "frame" {
			select {
			case <-s.events:
			default:
			}
			select {
			case s.events <- ev:
			default:
			}
		}
	}
}

func (s *Session) callCDP(method string, params any) (json.RawMessage, error) {
	if s.closed.Load() {
		return nil, errors.New("session closed")
	}
	id := s.nextID.Add(1)
	ch := make(chan json.RawMessage, 1)
	s.pendingMu.Lock()
	s.pending[id] = ch
	s.pendingMu.Unlock()

	defer func() {
		s.pendingMu.Lock()
		delete(s.pending, id)
		s.pendingMu.Unlock()
	}()

	payload := map[string]any{
		"id":     id,
		"method": method,
		"params": params,
	}
	s.cdpMu.Lock()
	err := s.cdp.WriteJSON(payload)
	s.cdpMu.Unlock()
	if err != nil {
		return nil, err
	}

	select {
	case res := <-ch:
		return res, nil
	case <-time.After(8 * time.Second):
		return nil, fmt.Errorf("CDP call %s timed out", method)
	case <-s.done:
		return nil, errors.New("session closed")
	}
}

func (s *Session) sendCDPAsync(method string, params any) {
	if s.closed.Load() {
		return
	}
	id := s.nextID.Add(1)
	s.cdpMu.Lock()
	_ = s.cdp.WriteJSON(map[string]any{
		"id":     id,
		"method": method,
		"params": params,
	})
	s.cdpMu.Unlock()
}

func (s *Session) readCDPLoop() {
	defer func() { _ = s.Close() }()
	for {
		_, data, err := s.cdp.ReadMessage()
		if err != nil {
			return
		}
		var msg struct {
			ID     int64           `json:"id"`
			Method string          `json:"method"`
			Params json.RawMessage `json:"params"`
			Result json.RawMessage `json:"result"`
		}
		if json.Unmarshal(data, &msg) != nil {
			continue
		}
		if msg.ID > 0 {
			s.pendingMu.Lock()
			ch := s.pending[msg.ID]
			s.pendingMu.Unlock()
			if ch != nil {
				select {
				case ch <- msg.Result:
				default:
				}
			}
			continue
		}

		switch msg.Method {
		case "Page.screencastFrame":
			var p struct {
				Data      string `json:"data"`
				SessionID int    `json:"sessionId"`
				Metadata  struct {
					DeviceWidth  int `json:"deviceWidth"`
					DeviceHeight int `json:"deviceHeight"`
				} `json:"metadata"`
			}
			if json.Unmarshal(msg.Params, &p) == nil {
				s.sendCDPAsync("Page.screencastFrameAck", map[string]any{"sessionId": p.SessionID})
				s.emit(OutEvent{
					Type:   "frame",
					Data:   p.Data,
					Width:  p.Metadata.DeviceWidth,
					Height: p.Metadata.DeviceHeight,
				})
			}
		case "Page.frameNavigated":
			var p struct {
				Frame struct {
					ParentID string `json:"parentId"`
					URL      string `json:"url"`
				} `json:"frame"`
			}
			if json.Unmarshal(msg.Params, &p) == nil && p.Frame.ParentID == "" && p.Frame.URL != "" {
				s.emit(OutEvent{Type: "navigated", URL: p.Frame.URL})
			}
		case "Page.navigatedWithinDocument":
			var p struct {
				URL string `json:"url"`
			}
			if json.Unmarshal(msg.Params, &p) == nil && p.URL != "" {
				s.emit(OutEvent{Type: "navigated", URL: p.URL})
			}
		case "Page.loadEventFired":
			s.emit(OutEvent{Type: "loading", Loading: false})
		}
	}
}

// HandleClientMsg dispatches an interactive browser command to Chromium via CDP.
func (s *Session) HandleClientMsg(msg ClientMsg) {
	switch msg.Type {
	case "navigate":
		target, err := security.ValidateInternetURL(msg.URL)
		if err != nil {
			s.emit(OutEvent{Type: "error", Error: err.Error()})
			return
		}
		s.emit(OutEvent{Type: "loading", Loading: true, URL: target})
		_, err = s.callCDP("Page.navigate", map[string]any{"url": target})
		if err != nil {
			s.emit(OutEvent{Type: "error", Error: err.Error()})
		}
	case "back":
		s.navigateHistory(-1)
	case "forward":
		s.navigateHistory(1)
	case "reload":
		s.emit(OutEvent{Type: "loading", Loading: true})
		_, _ = s.callCDP("Page.reload", map[string]any{})
	case "resize":
		if msg.Width >= 320 && msg.Height >= 240 && msg.Width <= 2560 && msg.Height <= 1600 {
			_, _ = s.callCDP("Emulation.setDeviceMetricsOverride", map[string]any{
				"width":             msg.Width,
				"height":            msg.Height,
				"deviceScaleFactor": 1,
				"mobile":            false,
			})
			_, _ = s.callCDP("Page.startScreencast", map[string]any{
				"format":        "jpeg",
				"quality":       78,
				"maxWidth":      msg.Width,
				"maxHeight":     msg.Height,
				"everyNthFrame": 1,
			})
		}
	case "mouse":
		btn := msg.Button
		if btn == "" {
			btn = "left"
		}
		evType := "mouseMoved"
		clickCount := 0
		switch msg.Action {
		case "down":
			evType = "mousePressed"
			clickCount = 1
		case "up":
			evType = "mouseReleased"
			clickCount = 1
		}
		s.sendCDPAsync("Input.dispatchMouseEvent", map[string]any{
			"type":       evType,
			"x":          msg.X,
			"y":          msg.Y,
			"button":     btn,
			"clickCount": clickCount,
		})
	case "wheel":
		s.sendCDPAsync("Input.dispatchMouseEvent", map[string]any{
			"type":   "mouseWheel",
			"x":      msg.X,
			"y":      msg.Y,
			"deltaX": msg.DeltaX,
			"deltaY": msg.DeltaY,
		})
	case "key":
		evType := "keyDown"
		switch msg.Action {
		case "up":
			evType = "keyUp"
		case "char":
			evType = "char"
		}
		params := map[string]any{
			"type": evType,
			"key":  msg.Key,
			"code": msg.Code,
		}
		if msg.Text != "" {
			params["text"] = msg.Text
			params["unmodifiedText"] = msg.Text
		}
		if msg.KeyCode > 0 {
			params["windowsVirtualKeyCode"] = msg.KeyCode
			params["nativeVirtualKeyCode"] = msg.KeyCode
		}
		s.sendCDPAsync("Input.dispatchKeyEvent", params)
	}
}

func (s *Session) navigateHistory(delta int) {
	raw, err := s.callCDP("Page.getNavigationHistory", map[string]any{})
	if err != nil {
		return
	}
	var hist struct {
		CurrentIndex int `json:"currentIndex"`
		Entries      []struct {
			ID  int    `json:"id"`
			URL string `json:"url"`
		} `json:"entries"`
	}
	if json.Unmarshal(raw, &hist) != nil {
		return
	}
	next := hist.CurrentIndex + delta
	if next < 0 || next >= len(hist.Entries) {
		return
	}
	s.emit(OutEvent{Type: "loading", Loading: true, URL: hist.Entries[next].URL})
	_, _ = s.callCDP("Page.navigateToHistoryEntry", map[string]any{"entryId": hist.Entries[next].ID})
}

// Close terminates the headless Chromium process and cleans up its temporary profile directory.
func (s *Session) Close() error {
	if !s.closed.CompareAndSwap(false, true) {
		return nil
	}
	close(s.done)
	if s.cdp != nil {
		_ = s.cdp.Close()
	}
	if s.cmd != nil && s.cmd.Process != nil {
		_ = s.cmd.Process.Kill()
	}
	if s.userDir != "" {
		_ = os.RemoveAll(s.userDir)
	}
	return nil
}
