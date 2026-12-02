package modules

import (
	"context"
	"testing"
	"time"

	"zuno/internal/sshcore"
)

func TestDockerSandboxWorkflowDemo(t *testing.T) {
	sess := sshcore.NewDemoSession(sshcore.ServerProfile{
		ID: "demo-sbx", Name: "demo", Host: "demo", Username: "ubuntu", AuthType: "demo",
	})
	defer func() { _ = sess.Close() }()

	runner := NewVPSSandboxRunner(sess)
	ctx := context.Background()

	// 1. Initial status: Docker ready, sandbox not yet installed
	st, err := GetSandboxStatus(ctx, runner)
	if err != nil {
		t.Fatalf("GetSandboxStatus failed: %v", err)
	}
	if !st.DockerInstalled || !st.DockerRunning {
		t.Fatalf("expected demo docker to be installed and running")
	}
	if st.SandboxExists {
		t.Fatalf("expected sandboxExists=false initially in demo")
	}

	// 2. Setup sandbox job
	jm := NewSandboxJobManager()
	job, err := jm.StartJob(runner, "setup_sandbox", "")
	if err != nil {
		t.Fatalf("StartJob setup_sandbox failed: %v", err)
	}
	waitJobSuccess(t, jm, job.ID)

	stAfter, err := GetSandboxStatus(ctx, runner)
	if err != nil || !stAfter.SandboxExists {
		t.Fatalf("expected sandboxExists=true after setup, err=%v", err)
	}

	// 3. Install & validate Claude, OpenCode, Gemini CLIs
	for _, cli := range []string{"claude", "opencode", "gemini"} {
		j, err := jm.StartJob(runner, "install_cli", cli)
		if err != nil {
			t.Fatalf("StartJob install_cli %s failed: %v", cli, err)
		}
		waitJobSuccess(t, jm, j.ID)
	}

	stFinal, err := GetSandboxStatus(ctx, runner)
	if err != nil {
		t.Fatalf("GetSandboxStatus final failed: %v", err)
	}
	for _, c := range stFinal.CLIs {
		if !c.Installed || !c.Running || !c.Validated {
			t.Errorf("expected CLI %s to be installed, running, and validated: %+v", c.ID, c)
		}
	}

	// 4. Reject invalid CLI
	if _, err := jm.StartJob(runner, "install_cli", "badcli"); err == nil {
		t.Fatal("expected error for invalid CLI id")
	}
}

func waitJobSuccess(t *testing.T, jm *SandboxJobManager, jobID string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		j, ok := jm.Get(jobID)
		if !ok {
			t.Fatalf("job %s missing", jobID)
		}
		if j.Status == "success" {
			return
		}
		if j.Status == "failed" {
			t.Fatalf("job %s failed: %s logs=%v", jobID, j.Error, j.Logs)
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for job %s", jobID)
}
