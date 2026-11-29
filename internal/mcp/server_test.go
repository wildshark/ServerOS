package mcp

import (
	"bytes"
	"encoding/json"
	"strings"
	"testing"

	"serveros/internal/security"
	"serveros/internal/sshcore"
)

func TestMCPStdioServer(t *testing.T) {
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

	srv := NewServer(mgr)
	input := strings.Join([]string{
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_servers","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"server_overview","arguments":{"serverId":"srv-demo-prod"}}}`,
	}, "\n") + "\n"

	var out bytes.Buffer
	if err := srv.ServeStdio(strings.NewReader(input), &out); err != nil {
		t.Fatalf("ServeStdio failed: %v", err)
	}

	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 4 {
		t.Fatalf("expected 4 JSON-RPC responses, got %d: %s", len(lines), out.String())
	}

	for i, line := range lines {
		var resp rpcResponse
		if err := json.Unmarshal([]byte(line), &resp); err != nil {
			t.Fatalf("line %d invalid JSON: %v", i, err)
		}
		if resp.Error != nil {
			t.Fatalf("line %d unexpected error: %+v", i, resp.Error)
		}
	}
	if !strings.Contains(lines[3], "prod-eu-01.internal") {
		t.Fatalf("expected server_overview to return demo hostname, got: %s", lines[3])
	}
}
