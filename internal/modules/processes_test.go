package modules

import (
	"context"
	"testing"

	"zuno/internal/sshcore"
)

func TestTaskManagerDemoAndSignalValidation(t *testing.T) {
	sess := sshcore.NewDemoSession(sshcore.ServerProfile{ID: "demo-test", Name: "demo", Host: "demo", Username: "ubuntu", AuthType: "demo"})
	defer func() { _ = sess.Close() }()

	ctx := context.Background()
	snap, err := GetTaskManager(ctx, sess)
	if err != nil {
		t.Fatalf("GetTaskManager failed: %v", err)
	}
	if snap.Total == 0 || len(snap.Processes) == 0 {
		t.Fatalf("expected non-empty processes in demo snapshot")
	}
	if snap.Overview.Hostname != "prod-eu-01.internal" {
		t.Fatalf("unexpected hostname: %q", snap.Overview.Hostname)
	}

	// Security: reject PID <= 1
	if _, err := SignalProcess(ctx, sess, 1, "KILL"); err == nil {
		t.Fatal("expected error when signaling PID 1")
	}
	if _, err := SignalProcess(ctx, sess, -5, "TERM"); err == nil {
		t.Fatal("expected error when signaling negative PID")
	}

	// Security: reject non-allowlisted signals (injection attempt)
	if _, err := SignalProcess(ctx, sess, 2044, "TERM; rm -rf /"); err == nil {
		t.Fatal("expected error for invalid signal")
	}

	// Functional: STOP -> CONT -> TERM on demo process 4890
	if _, err := SignalProcess(ctx, sess, 4890, "STOP"); err != nil {
		t.Fatalf("STOP failed: %v", err)
	}
	snap2, err := GetTaskManager(ctx, sess)
	if err != nil {
		t.Fatalf("GetTaskManager after STOP failed: %v", err)
	}
	if snap2.Stopped < 1 {
		t.Fatalf("expected at least 1 stopped process, got %d", snap2.Stopped)
	}

	if _, err := SignalProcess(ctx, sess, 4890, "TERM"); err != nil {
		t.Fatalf("TERM failed: %v", err)
	}
	snap3, err := GetTaskManager(ctx, sess)
	if err != nil {
		t.Fatalf("GetTaskManager after TERM failed: %v", err)
	}
	if snap3.Total != snap.Total-1 {
		t.Fatalf("expected process count %d after TERM, got %d", snap.Total-1, snap3.Total)
	}
}
