package browser

import (
	"testing"
)

func TestGetStatusAndEngineInference(t *testing.T) {
	if got := inferEngineName(`C:\Program Files\Google\Chrome\Application\chrome.exe`); got != "Google Chrome (Chromium)" {
		t.Fatalf("unexpected chrome engine name: %s", got)
	}
	if got := inferEngineName(`C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`); got != "Microsoft Edge (Chromium)" {
		t.Fatalf("unexpected edge engine name: %s", got)
	}
	if got := inferEngineName(`/usr/bin/chromium`); got != "Chromium" {
		t.Fatalf("unexpected chromium engine name: %s", got)
	}

	st := GetStatus()
	// Verify GetStatus returns a coherent struct regardless of host environment
	if st.Available && st.Engine == "" {
		t.Fatal("expected non-empty Engine when Chromium is available")
	}
	if !st.Available && st.Error == "" {
		t.Fatal("expected Error message when Chromium is unavailable")
	}
}
