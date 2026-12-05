package modules

import "testing"

func TestParseLogErrors(t *testing.T) {
	sample := `
2026-12-05T08:00:01Z host systemd[1]: Started Zuno Gateway.
2026-12-05T08:00:05Z host nginx[1042]: [error] upstream connection refused while connecting to 127.0.0.1:8080
2026-12-05T08:00:09Z host kernel: Out of memory: oom-killer invoked for process python3
2026-12-05T08:00:12Z host sshd[882]: warning: authentication timeout from 203.0.113.10
`
	rep := ParseLogErrors(sample)
	if rep.TotalScanned != 4 {
		t.Fatalf("expected 4 scanned lines, got %d", rep.TotalScanned)
	}
	if rep.CriticalCount != 1 || rep.ErrorCount != 1 || rep.WarningCount != 1 {
		t.Fatalf("unexpected severity counts: %+v", rep)
	}
	if rep.Entries[0].Source != "nginx" {
		t.Fatalf("expected source nginx, got %q", rep.Entries[0].Source)
	}
}
