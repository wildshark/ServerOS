package dbmanager

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"zuno/internal/security"
)

func newTestManager(t *testing.T) *Manager {
	t.Helper()
	dir := t.TempDir()
	vault, err := security.NewVault(dir, "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef")
	if err != nil {
		t.Fatalf("NewVault: %v", err)
	}
	mgr, err := NewManager(dir, vault, nil, true)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	t.Cleanup(mgr.Close)
	return mgr
}

func TestEncryptedProfilesAndRBACMFA(t *testing.T) {
	dir := t.TempDir()
	key := "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"
	vault, err := security.NewVault(dir, key)
	if err != nil {
		t.Fatalf("NewVault: %v", err)
	}
	mgr, err := NewManager(dir, vault, nil, true)
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}

	saved, err := mgr.SaveProfile(ConnectionProfile{
		Name:        "Protected Prod DB",
		Engine:      EnginePostgres,
		Environment: "production",
		Host:        "10.0.0.50",
		Port:        5432,
		Username:    "sec_dba",
		Password:    "super-secret-db-pass",
		DefaultDB:   "vault_db",
		SSLEnabled:  true,
		Role:        "admin",
		MFARequired: true,
		MFACode:     "482910",
		IsDemo:      true,
	})
	if err != nil {
		t.Fatalf("SaveProfile: %v", err)
	}
	if !saved.HasPassword {
		t.Fatalf("expected HasPassword=true")
	}

	// Ensure raw encrypted file on disk never contains cleartext password or MFA code
	rawDisk, err := os.ReadFile(filepath.Join(dir, "db_profiles.enc"))
	if err != nil {
		t.Fatalf("ReadFile db_profiles.enc: %v", err)
	}
	if bytes.Contains(rawDisk, []byte("super-secret-db-pass")) || bytes.Contains(rawDisk, []byte("482910")) {
		t.Fatalf("cleartext secret leaked in db_profiles.enc")
	}
	mgr.Close()

	// Reload from disk and verify MFA + RBAC enforcement
	mgr2, err := NewManager(dir, vault, nil, true)
	if err != nil {
		t.Fatalf("reload NewManager: %v", err)
	}
	defer mgr2.Close()

	ctx := context.Background()
	if err := mgr2.CreateDatabase(ctx, saved.ID, "sec_clone", "UTF8", ""); err != nil {
		t.Fatalf("CreateDatabase: %v", err)
	}
	// Destructive DropDatabase without MFA code must fail with ErrMFARequired
	if err := mgr2.DropDatabase(ctx, saved.ID, "sec_clone", ""); !errors.Is(err, ErrMFARequired) {
		t.Fatalf("expected ErrMFARequired, got %v", err)
	}
	// With valid MFA code must succeed
	if err := mgr2.DropDatabase(ctx, saved.ID, "sec_clone", "482910"); err != nil {
		t.Fatalf("DropDatabase with MFA failed: %v", err)
	}

	// Viewer RBAC profile must reject writes/DDL
	viewer, err := mgr2.SaveProfile(ConnectionProfile{
		Name:      "ReadOnly Replica",
		Engine:    EngineMariaDB,
		Host:      "10.0.0.51",
		Username:  "reader",
		DefaultDB: "commerce_stg",
		Role:      "viewer",
		IsDemo:    true,
	})
	if err != nil {
		t.Fatalf("SaveProfile viewer: %v", err)
	}
	if err := mgr2.CreateDatabase(ctx, viewer.ID, "unauthorized_db", "", ""); !errors.Is(err, ErrForbidden) {
		t.Fatalf("expected ErrForbidden for viewer role, got %v", err)
	}
}

func TestDatabaseTableDataAndQueryStudio(t *testing.T) {
	mgr := newTestManager(t)
	ctx := context.Background()

	// SQLi identifier rejection
	if err := mgr.CreateDatabase(ctx, "db-demo-pg", "bad; DROP DATABASE zuno_prod;--", "", ""); err == nil {
		t.Fatalf("expected SQL injection identifier to be rejected")
	}

	// Clone & rename database
	if err := mgr.CloneDatabase(ctx, "db-demo-pg", "zuno_prod", "zuno_staging_copy", ""); err != nil {
		t.Fatalf("CloneDatabase: %v", err)
	}
	if err := mgr.RenameDatabase(ctx, "db-demo-pg", "zuno_staging_copy", "zuno_qa", ""); err != nil {
		t.Fatalf("RenameDatabase: %v", err)
	}

	// Create table via Table Designer
	err := mgr.SaveTable(ctx, "db-demo-pg", "zuno_qa", TableSchema{
		Name: "api_tokens",
		Columns: []ColumnDef{
			{Name: "id", Type: "BIGSERIAL", PrimaryKey: true, AutoIncrement: true},
			{Name: "label", Type: "VARCHAR(100)"},
			{Name: "scopes", Type: "VARCHAR(120)", DefaultValue: "'read'"},
		},
		ForeignKeys: []ForeignKeyDef{
			{Name: "fk_token_user", Column: "id", RefTable: "users", RefColumn: "id"},
		},
	}, true)
	if err != nil {
		t.Fatalf("SaveTable: %v", err)
	}

	// Insert, Query, Update, Bulk Delete rows
	n, err := mgr.InsertRows(ctx, "db-demo-pg", "zuno_qa", "api_tokens", []map[string]any{
		{"label": "CI Runner", "scopes": "deploy"},
		{"label": "Grafana Reader", "scopes": "metrics"},
	})
	if err != nil || n != 2 {
		t.Fatalf("InsertRows: n=%d err=%v", n, err)
	}

	grid, err := mgr.QueryRows(ctx, "db-demo-pg", "zuno_qa", "api_tokens", TableDataQuery{Search: "grafana"})
	if err != nil || grid.TotalCount != 1 {
		t.Fatalf("QueryRows search: count=%d err=%v", grid.TotalCount, err)
	}

	if err := mgr.UpdateRow(ctx, "db-demo-pg", "zuno_qa", "api_tokens", "id", 1, map[string]any{"scopes": "admin"}); err != nil {
		t.Fatalf("UpdateRow: %v", err)
	}

	delCount, err := mgr.DeleteRows(ctx, "db-demo-pg", "zuno_qa", "api_tokens", "id", []any{1, 2})
	if err != nil || delCount != 2 {
		t.Fatalf("DeleteRows: del=%d err=%v", delCount, err)
	}

	// SQL Query Studio + UPDATE + EXPLAIN
	if _, err := mgr.ExecuteSQL(ctx, "db-demo-pg", "zuno_prod", "UPDATE servers SET status = 'online' WHERE id = 3;", false, ""); err != nil {
		t.Fatalf("ExecuteSQL UPDATE: %v", err)
	}
	qRes, err := mgr.ExecuteSQL(ctx, "db-demo-pg", "zuno_prod", "SELECT * FROM servers WHERE status = 'online' LIMIT 10;", false, "")
	if err != nil || len(qRes.Rows) == 0 {
		t.Fatalf("ExecuteSQL SELECT: rows=%d err=%v", len(qRes.Rows), err)
	}
	expRes, err := mgr.ExecuteSQL(ctx, "db-demo-pg", "zuno_prod", "SELECT * FROM servers WHERE status = 'online'", true, "")
	if err != nil || len(expRes.ExplainPlan) == 0 {
		t.Fatalf("ExecuteSQL EXPLAIN: plan=%v err=%v", expRes.ExplainPlan, err)
	}
}

func TestImportExportBackupsAIAndMonitoring(t *testing.T) {
	mgr := newTestManager(t)
	ctx := context.Background()

	// Export in all 6 formats and re-import tabular formats
	for _, fmtName := range []string{"csv", "json", "xml", "xlsx", "sql", "pdf"} {
		payload, ctype, fname, err := mgr.ExportData(ctx, "db-demo-maria", "commerce_stg", "customers", fmtName)
		if err != nil || len(payload) == 0 || ctype == "" || fname == "" {
			t.Fatalf("ExportData(%s) failed: len=%d err=%v", fmtName, len(payload), err)
		}
		if fmtName == "pdf" && !bytes.HasPrefix(payload, []byte("%PDF-1.4")) {
			t.Fatalf("expected valid PDF header")
		}
		if fmtName == "csv" || fmtName == "json" || fmtName == "xml" || fmtName == "xlsx" {
			rows, pErr := ParseImportRows(fmtName, payload)
			if pErr != nil || len(rows) < 3 {
				t.Fatalf("ParseImportRows(%s) roundtrip failed: rows=%d err=%v", fmtName, len(rows), pErr)
			}
		}
	}

	// Queue compressed backup and verify completion + restore
	bkp, err := mgr.EnqueueBackup("db-demo-pg", "zuno_prod", "full", true)
	if err != nil {
		t.Fatalf("EnqueueBackup: %v", err)
	}
	deadline := time.Now().Add(3 * time.Second)
	var completed BackupRecord
	for time.Now().Before(deadline) {
		list := mgr.ListBackups("db-demo-pg")
		if len(list) > 0 && list[0].ID == bkp.ID && list[0].Status == "completed" {
			completed = list[0]
			break
		}
		time.Sleep(25 * time.Millisecond)
	}
	if completed.Status != "completed" || completed.SizeBytes == 0 {
		t.Fatalf("backup did not complete: %+v", completed)
	}

	applied, err := mgr.RestoreBackup("db-demo-pg", completed.ID, "zuno_restored", "")
	if err != nil || applied == 0 {
		t.Fatalf("RestoreBackup: applied=%d err=%v", applied, err)
	}

	// AI Assistant FK-aware NL2SQL + Suggest Indexes
	aiResp, err := mgr.AskAI(ctx, "db-demo-pg", AIRequest{
		Task:     "nl2sql",
		Database: "zuno_prod",
		Prompt:   "Join servers and users to list fleet owners",
	})
	if err != nil || !strings.Contains(strings.ToUpper(aiResp.SQL), "JOIN") {
		t.Fatalf("AskAI nl2sql expected JOIN: %+v err=%v", aiResp, err)
	}

	mon, err := mgr.GetMonitorSnapshot(ctx, "db-demo-pg", "zuno_prod")
	if err != nil || mon.ActiveConnections <= 0 {
		t.Fatalf("GetMonitorSnapshot: %+v err=%v", mon, err)
	}

	if len(mgr.ListAuditEntries(20)) == 0 {
		t.Fatalf("expected audit trail entries")
	}
}
