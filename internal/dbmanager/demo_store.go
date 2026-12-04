package dbmanager

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type demoTable struct {
	Schema TableSchema      `json:"schema"`
	Rows   []map[string]any `json:"rows"`
	NextID int64            `json:"nextId"`
}

type demoDatabase struct {
	Name       string                 `json:"name"`
	Charset    string                 `json:"charset"`
	Tables     map[string]*demoTable  `json:"tables"`
	Objects    map[string]DBObject    `json:"objects"` // key: kind + ":" + name
}

type demoServer struct {
	Engine    EngineType               `json:"engine"`
	Databases map[string]*demoDatabase `json:"databases"`
	Users     map[string]*DBUser       `json:"users"`
	QueryHits int64                    `json:"queryHits"`
}

type demoStore struct {
	mu      sync.RWMutex
	servers map[string]*demoServer
}

func newDemoStore() *demoStore {
	ds := &demoStore{
		servers: make(map[string]*demoServer),
	}
	ds.seedDefaults()
	return ds
}

func (ds *demoStore) ensureServerLocked(profileID string, engine EngineType, defaultDB string) *demoServer {
	srv, ok := ds.servers[profileID]
	if !ok {
		if defaultDB == "" {
			if engine == EngineSQLite {
				defaultDB = "main"
			} else {
				defaultDB = "app_db"
			}
		}
		charset := "utf8mb4"
		if engine == EnginePostgres || engine == EngineSQLite {
			charset = "UTF8"
		}
		srv = &demoServer{
			Engine: engine,
			Databases: map[string]*demoDatabase{
				defaultDB: {
					Name:    defaultDB,
					Charset: charset,
					Tables:  make(map[string]*demoTable),
					Objects: make(map[string]DBObject),
				},
			},
			Users: map[string]*DBUser{
				"admin": {
					Username:  "admin",
					Host:      "%",
					Role:      "DBA",
					Superuser: true,
					Privileges: []PrivilegeRule{
						{Level: "global", Privileges: []string{"ALL PRIVILEGES"}},
					},
				},
			},
		}
		ds.servers[profileID] = srv
	}
	return srv
}

func (ds *demoStore) seedDefaults() {
	now := time.Now().UTC().Format("2006-01-02 15:04:05")

	// 1. PostgreSQL Production Demo (db-demo-pg)
	pgDB := &demoDatabase{
		Name:    "zuno_prod",
		Charset: "UTF8",
		Tables:  make(map[string]*demoTable),
		Objects: make(map[string]DBObject),
	}
	pgDB.Tables["users"] = &demoTable{
		NextID: 5,
		Schema: TableSchema{
			Name:   "users",
			Engine: "heap",
			PosX:   60,
			PosY:   60,
			Columns: []ColumnDef{
				{Name: "id", Type: "BIGSERIAL", PrimaryKey: true, AutoIncrement: true},
				{Name: "email", Type: "VARCHAR(180)", Unique: true},
				{Name: "full_name", Type: "VARCHAR(120)"},
				{Name: "role", Type: "VARCHAR(32)", DefaultValue: "'operator'"},
				{Name: "mfa_enabled", Type: "BOOLEAN", DefaultValue: "true"},
				{Name: "status", Type: "VARCHAR(24)", DefaultValue: "'active'"},
				{Name: "created_at", Type: "TIMESTAMPTZ", DefaultValue: "NOW()"},
			},
			Indexes: []IndexDef{
				{Name: "idx_users_role_status", Columns: []string{"role", "status"}, Method: "btree"},
			},
			Constraints: []string{"CHECK (status IN ('active', 'suspended', 'invited'))"},
		},
		Rows: []map[string]any{
			{"id": int64(1), "email": "ada@zuno.internal", "full_name": "Ada Lovelace", "role": "superadmin", "mfa_enabled": true, "status": "active", "created_at": "2026-10-01 09:00:00"},
			{"id": int64(2), "email": "linus@zuno.internal", "full_name": "Linus Torvalds", "role": "sre", "mfa_enabled": true, "status": "active", "created_at": "2026-10-04 11:30:00"},
			{"id": int64(3), "email": "grace@zuno.internal", "full_name": "Grace Hopper", "role": "dba", "mfa_enabled": true, "status": "active", "created_at": "2026-10-12 14:15:00"},
			{"id": int64(4), "email": "audit-bot@zuno.internal", "full_name": "Compliance Auditor", "role": "viewer", "mfa_enabled": false, "status": "active", "created_at": "2026-11-02 08:20:00"},
		},
	}
	pgDB.Tables["servers"] = &demoTable{
		NextID: 4,
		Schema: TableSchema{
			Name:   "servers",
			Engine: "heap",
			PosX:   430,
			PosY:   50,
			Columns: []ColumnDef{
				{Name: "id", Type: "BIGSERIAL", PrimaryKey: true, AutoIncrement: true},
				{Name: "owner_id", Type: "BIGINT"},
				{Name: "hostname", Type: "VARCHAR(120)", Unique: true},
				{Name: "ip_address", Type: "INET"},
				{Name: "region", Type: "VARCHAR(40)", DefaultValue: "'eu-central-1'"},
				{Name: "cpu_cores", Type: "INTEGER", DefaultValue: "8"},
				{Name: "status", Type: "VARCHAR(24)", DefaultValue: "'online'"},
			},
			ForeignKeys: []ForeignKeyDef{
				{Name: "fk_servers_owner", Column: "owner_id", RefTable: "users", RefColumn: "id", OnDelete: "RESTRICT", OnUpdate: "CASCADE"},
			},
			Indexes: []IndexDef{
				{Name: "idx_servers_owner", Columns: []string{"owner_id"}, Method: "btree"},
				{Name: "idx_servers_region", Columns: []string{"region"}, Method: "btree"},
			},
		},
		Rows: []map[string]any{
			{"id": int64(1), "owner_id": int64(1), "hostname": "prod-eu-01", "ip_address": "10.24.0.14", "region": "eu-central-1", "cpu_cores": int64(16), "status": "online"},
			{"id": int64(2), "owner_id": int64(2), "hostname": "db-primary-eu", "ip_address": "10.24.0.21", "region": "eu-central-1", "cpu_cores": int64(32), "status": "online"},
			{"id": int64(3), "owner_id": int64(3), "hostname": "worker-us-04", "ip_address": "10.42.1.19", "region": "us-east-1", "cpu_cores": int64(8), "status": "maintenance"},
		},
	}
	pgDB.Tables["deployments"] = &demoTable{
		NextID: 4,
		Schema: TableSchema{
			Name:   "deployments",
			Engine: "heap",
			PosX:   800,
			PosY:   70,
			Columns: []ColumnDef{
				{Name: "id", Type: "BIGSERIAL", PrimaryKey: true, AutoIncrement: true},
				{Name: "server_id", Type: "BIGINT"},
				{Name: "deployed_by", Type: "BIGINT"},
				{Name: "service_name", Type: "VARCHAR(100)"},
				{Name: "version", Type: "VARCHAR(32)"},
				{Name: "status", Type: "VARCHAR(24)", DefaultValue: "'succeeded'"},
				{Name: "deployed_at", Type: "TIMESTAMPTZ", DefaultValue: "NOW()"},
			},
			ForeignKeys: []ForeignKeyDef{
				{Name: "fk_deploy_server", Column: "server_id", RefTable: "servers", RefColumn: "id", OnDelete: "CASCADE"},
				{Name: "fk_deploy_user", Column: "deployed_by", RefTable: "users", RefColumn: "id", OnDelete: "SET NULL"},
			},
			Indexes: []IndexDef{
				{Name: "idx_deploy_server_status", Columns: []string{"server_id", "status"}, Method: "btree"},
			},
		},
		Rows: []map[string]any{
			{"id": int64(1), "server_id": int64(1), "deployed_by": int64(1), "service_name": "zuno-gateway", "version": "2.10.0", "status": "succeeded", "deployed_at": now},
			{"id": int64(2), "server_id": int64(2), "deployed_by": int64(3), "service_name": "pgbouncer-pool", "version": "1.23.1", "status": "succeeded", "deployed_at": "2026-11-29 18:45:00"},
			{"id": int64(3), "server_id": int64(3), "deployed_by": int64(2), "service_name": "telemetry-agent", "version": "1.9.4", "status": "rolling", "deployed_at": now},
		},
	}
	pgDB.Tables["audit_events"] = &demoTable{
		NextID: 4,
		Schema: TableSchema{
			Name:   "audit_events",
			Engine: "heap",
			PosX:   430,
			PosY:   350,
			Columns: []ColumnDef{
				{Name: "id", Type: "BIGSERIAL", PrimaryKey: true, AutoIncrement: true},
				{Name: "actor_id", Type: "BIGINT"},
				{Name: "action", Type: "VARCHAR(80)"},
				{Name: "resource", Type: "VARCHAR(160)"},
				{Name: "severity", Type: "VARCHAR(16)", DefaultValue: "'info'"},
				{Name: "created_at", Type: "TIMESTAMPTZ", DefaultValue: "NOW()"},
			},
			ForeignKeys: []ForeignKeyDef{
				{Name: "fk_audit_actor", Column: "actor_id", RefTable: "users", RefColumn: "id", OnDelete: "SET NULL"},
			},
		},
		Rows: []map[string]any{
			{"id": int64(1), "actor_id": int64(1), "action": "GRANT_PRIVILEGE", "resource": "zuno_prod.users", "severity": "medium", "created_at": "2026-11-30 10:12:00"},
			{"id": int64(2), "actor_id": int64(3), "action": "BACKUP_FULL", "resource": "zuno_prod", "severity": "info", "created_at": "2026-12-01 02:00:00"},
			{"id": int64(3), "actor_id": int64(2), "action": "ALTER_TABLE", "resource": "zuno_prod.servers", "severity": "low", "created_at": now},
		},
	}
	pgDB.Objects["view:v_active_fleet"] = DBObject{
		Name:       "v_active_fleet",
		Kind:       "view",
		Definition: "CREATE VIEW v_active_fleet AS\nSELECT s.id, s.hostname, s.ip_address, s.region, u.email AS owner_email\nFROM servers s\nJOIN users u ON s.owner_id = u.id\nWHERE s.status = 'online';",
		CreatedAt:  "2026-10-15",
	}
	pgDB.Objects["procedure:sp_rotate_audit_logs"] = DBObject{
		Name:       "sp_rotate_audit_logs",
		Kind:       "procedure",
		Definition: "CREATE PROCEDURE sp_rotate_audit_logs(retention_days INT)\nLANGUAGE plpgsql AS $$\nBEGIN\n  DELETE FROM audit_events WHERE created_at < NOW() - (retention_days || ' days')::INTERVAL;\nEND;\n$$;",
		CreatedAt:  "2026-10-20",
	}
	pgDB.Objects["function:fn_active_server_count"] = DBObject{
		Name:       "fn_active_server_count",
		Kind:       "function",
		Definition: "CREATE FUNCTION fn_active_server_count() RETURNS BIGINT\nLANGUAGE sql STABLE AS $$\n  SELECT COUNT(*) FROM servers WHERE status = 'online';\n$$;",
		CreatedAt:  "2026-10-22",
	}
	pgDB.Objects["trigger:trg_servers_audit"] = DBObject{
		Name:       "trg_servers_audit",
		Kind:       "trigger",
		Table:      "servers",
		Definition: "CREATE TRIGGER trg_servers_audit AFTER UPDATE ON servers\nFOR EACH ROW EXECUTE FUNCTION fn_record_server_change();",
		CreatedAt:  "2026-11-01",
	}
	pgDB.Objects["event:ev_nightly_analyze"] = DBObject{
		Name:       "ev_nightly_analyze",
		Kind:       "event",
		Definition: "-- pg_cron schedule: 0 3 * * *\nVACUUM (ANALYZE) users, servers, deployments, audit_events;",
		CreatedAt:  "2026-11-05",
	}

	pgAnalytics := &demoDatabase{
		Name:    "zuno_analytics",
		Charset: "UTF8",
		Tables: map[string]*demoTable{
			"daily_kpis": {
				NextID: 3,
				Schema: TableSchema{
					Name: "daily_kpis", Engine: "heap", PosX: 80, PosY: 80,
					Columns: []ColumnDef{
						{Name: "id", Type: "BIGSERIAL", PrimaryKey: true, AutoIncrement: true},
						{Name: "metric_date", Type: "DATE"},
						{Name: "queries_total", Type: "BIGINT"},
						{Name: "p95_latency_ms", Type: "NUMERIC(8,2)"},
					},
				},
				Rows: []map[string]any{
					{"id": int64(1), "metric_date": "2026-12-02", "queries_total": int64(482910), "p95_latency_ms": 4.25},
					{"id": int64(2), "metric_date": "2026-12-03", "queries_total": int64(519400), "p95_latency_ms": 3.80},
				},
			},
		},
		Objects: make(map[string]DBObject),
	}

	ds.servers["db-demo-pg"] = &demoServer{
		Engine: EnginePostgres,
		Databases: map[string]*demoDatabase{
			"zuno_prod":      pgDB,
			"zuno_analytics": pgAnalytics,
		},
		Users: map[string]*DBUser{
			"zuno_admin": {
				Username:  "zuno_admin",
				Host:      "10.24.0.0/16",
				Role:      "superuser",
				Superuser: true,
				Privileges: []PrivilegeRule{
					{Level: "global", Privileges: []string{"ALL PRIVILEGES"}},
				},
			},
			"app_writer": {
				Username:  "app_writer",
				Host:      "10.24.0.0/16",
				Role:      "readwrite",
				Superuser: false,
				Privileges: []PrivilegeRule{
					{Level: "database", Database: "zuno_prod", Privileges: []string{"CONNECT", "CREATE"}},
					{Level: "table", Database: "zuno_prod", Table: "deployments", Privileges: []string{"SELECT", "INSERT", "UPDATE"}},
				},
			},
			"bi_readonly": {
				Username:  "bi_readonly",
				Host:      "%",
				Role:      "readonly",
				Superuser: false,
				Privileges: []PrivilegeRule{
					{Level: "database", Database: "zuno_analytics", Privileges: []string{"SELECT"}},
					{Level: "column", Database: "zuno_prod", Table: "users", Column: "email", Privileges: []string{"SELECT"}},
				},
			},
		},
	}

	// 2. MariaDB Staging Demo (db-demo-maria)
	mariaDB := &demoDatabase{
		Name:    "commerce_stg",
		Charset: "utf8mb4",
		Tables:  make(map[string]*demoTable),
		Objects: make(map[string]DBObject),
	}
	mariaDB.Tables["customers"] = &demoTable{
		NextID: 4,
		Schema: TableSchema{
			Name: "customers", Engine: "InnoDB", PosX: 60, PosY: 60,
			Columns: []ColumnDef{
				{Name: "id", Type: "BIGINT UNSIGNED", PrimaryKey: true, AutoIncrement: true},
				{Name: "email", Type: "VARCHAR(180)", Unique: true},
				{Name: "name", Type: "VARCHAR(120)"},
				{Name: "tier", Type: "VARCHAR(24)", DefaultValue: "'standard'"},
				{Name: "country", Type: "CHAR(2)", DefaultValue: "'DE'"},
			},
		},
		Rows: []map[string]any{
			{"id": int64(1), "email": "claire@nordic.io", "name": "Claire Lindqvist", "tier": "enterprise", "country": "SE"},
			{"id": int64(2), "email": "marco@alpine.ch", "name": "Marco Bernasconi", "tier": "pro", "country": "CH"},
			{"id": int64(3), "email": "yuki@tokyo-cloud.jp", "name": "Yuki Takahashi", "tier": "enterprise", "country": "JP"},
		},
	}
	mariaDB.Tables["products"] = &demoTable{
		NextID: 4,
		Schema: TableSchema{
			Name: "products", Engine: "InnoDB", PosX: 60, PosY: 330,
			Columns: []ColumnDef{
				{Name: "id", Type: "BIGINT UNSIGNED", PrimaryKey: true, AutoIncrement: true},
				{Name: "sku", Type: "VARCHAR(48)", Unique: true},
				{Name: "title", Type: "VARCHAR(160)"},
				{Name: "price", Type: "DECIMAL(10,2)"},
				{Name: "stock", Type: "INT", DefaultValue: "0"},
				{Name: "status", Type: "VARCHAR(24)", DefaultValue: "'active'"},
			},
		},
		Rows: []map[string]any{
			{"id": int64(1), "sku": "ZUNO-NVME-2T", "title": "Dedicated NVMe Node 2TB", "price": 189.00, "stock": int64(42), "status": "active"},
			{"id": int64(2), "sku": "ZUNO-K8S-HA", "title": "Managed HA Control Plane", "price": 299.00, "stock": int64(18), "status": "active"},
			{"id": int64(3), "sku": "ZUNO-BKP-S3", "title": "Immutable S3 Vault 5TB", "price": 79.00, "stock": int64(120), "status": "active"},
		},
	}
	mariaDB.Tables["orders"] = &demoTable{
		NextID: 4,
		Schema: TableSchema{
			Name: "orders", Engine: "InnoDB", PosX: 440, PosY: 70,
			Columns: []ColumnDef{
				{Name: "id", Type: "BIGINT UNSIGNED", PrimaryKey: true, AutoIncrement: true},
				{Name: "customer_id", Type: "BIGINT UNSIGNED"},
				{Name: "order_no", Type: "VARCHAR(36)", Unique: true},
				{Name: "total_eur", Type: "DECIMAL(10,2)"},
				{Name: "status", Type: "VARCHAR(24)", DefaultValue: "'paid'"},
			},
			ForeignKeys: []ForeignKeyDef{
				{Name: "fk_orders_customer", Column: "customer_id", RefTable: "customers", RefColumn: "id", OnDelete: "RESTRICT"},
			},
			Indexes: []IndexDef{
				{Name: "idx_orders_customer", Columns: []string{"customer_id"}, Method: "BTREE"},
			},
		},
		Rows: []map[string]any{
			{"id": int64(1), "customer_id": int64(1), "order_no": "ORD-2026-9001", "total_eur": 488.00, "status": "paid"},
			{"id": int64(2), "customer_id": int64(3), "order_no": "ORD-2026-9002", "total_eur": 299.00, "status": "paid"},
			{"id": int64(3), "customer_id": int64(2), "order_no": "ORD-2026-9003", "total_eur": 79.00, "status": "pending"},
		},
	}
	mariaDB.Tables["order_items"] = &demoTable{
		NextID: 4,
		Schema: TableSchema{
			Name: "order_items", Engine: "InnoDB", PosX: 800, PosY: 190,
			Columns: []ColumnDef{
				{Name: "id", Type: "BIGINT UNSIGNED", PrimaryKey: true, AutoIncrement: true},
				{Name: "order_id", Type: "BIGINT UNSIGNED"},
				{Name: "product_id", Type: "BIGINT UNSIGNED"},
				{Name: "qty", Type: "INT", DefaultValue: "1"},
				{Name: "unit_price", Type: "DECIMAL(10,2)"},
			},
			ForeignKeys: []ForeignKeyDef{
				{Name: "fk_items_order", Column: "order_id", RefTable: "orders", RefColumn: "id", OnDelete: "CASCADE"},
				{Name: "fk_items_product", Column: "product_id", RefTable: "products", RefColumn: "id", OnDelete: "RESTRICT"},
			},
		},
		Rows: []map[string]any{
			{"id": int64(1), "order_id": int64(1), "product_id": int64(1), "qty": int64(1), "unit_price": 189.00},
			{"id": int64(2), "order_id": int64(1), "product_id": int64(2), "qty": int64(1), "unit_price": 299.00},
			{"id": int64(3), "order_id": int64(2), "product_id": int64(2), "qty": int64(1), "unit_price": 299.00},
		},
	}
	mariaDB.Objects["view:v_customer_spend"] = DBObject{
		Name:       "v_customer_spend",
		Kind:       "view",
		Definition: "CREATE VIEW v_customer_spend AS\nSELECT c.name, c.tier, SUM(o.total_eur) AS lifetime_eur\nFROM customers c JOIN orders o ON o.customer_id = c.id\nGROUP BY c.id;",
		CreatedAt:  "2026-11-10",
	}
	mariaDB.Objects["event:ev_cleanup_pending_orders"] = DBObject{
		Name:       "ev_cleanup_pending_orders",
		Kind:       "event",
		Definition: "CREATE EVENT ev_cleanup_pending_orders\nON SCHEDULE EVERY 1 HOUR\nDO UPDATE orders SET status = 'expired' WHERE status = 'pending';",
		CreatedAt:  "2026-11-12",
	}

	ds.servers["db-demo-maria"] = &demoServer{
		Engine: EngineMariaDB,
		Databases: map[string]*demoDatabase{
			"commerce_stg": mariaDB,
		},
		Users: map[string]*DBUser{
			"commerce_app": {
				Username: "commerce_app", Host: "%", Role: "app_owner", Superuser: false,
				Privileges: []PrivilegeRule{
					{Level: "database", Database: "commerce_stg", Privileges: []string{"SELECT", "INSERT", "UPDATE", "DELETE", "CREATE", "INDEX"}},
				},
			},
		},
	}

	// 3. SQLite Development Demo (db-demo-sqlite)
	sqliteDB := &demoDatabase{
		Name:    "main",
		Charset: "UTF8",
		Tables: map[string]*demoTable{
			"devices": {
				NextID: 3,
				Schema: TableSchema{
					Name: "devices", Engine: "sqlite", PosX: 70, PosY: 80,
					Columns: []ColumnDef{
						{Name: "id", Type: "INTEGER", PrimaryKey: true, AutoIncrement: true},
						{Name: "serial_no", Type: "TEXT", Unique: true},
						{Name: "site", Type: "TEXT"},
						{Name: "firmware", Type: "TEXT"},
						{Name: "status", Type: "TEXT", DefaultValue: "'online'"},
					},
				},
				Rows: []map[string]any{
					{"id": int64(1), "serial_no": "EDGE-FRA-001", "site": "Frankfurt DC1", "firmware": "v4.2.1", "status": "online"},
					{"id": int64(2), "serial_no": "EDGE-AMS-002", "site": "Amsterdam POP", "firmware": "v4.2.0", "status": "online"},
				},
			},
			"sensor_readings": {
				NextID: 4,
				Schema: TableSchema{
					Name: "sensor_readings", Engine: "sqlite", PosX: 450, PosY: 80,
					Columns: []ColumnDef{
						{Name: "id", Type: "INTEGER", PrimaryKey: true, AutoIncrement: true},
						{Name: "device_id", Type: "INTEGER"},
						{Name: "metric", Type: "TEXT"},
						{Name: "value", Type: "REAL"},
						{Name: "recorded_at", Type: "TEXT"},
					},
					ForeignKeys: []ForeignKeyDef{
						{Name: "fk_reading_device", Column: "device_id", RefTable: "devices", RefColumn: "id", OnDelete: "CASCADE"},
					},
				},
				Rows: []map[string]any{
					{"id": int64(1), "device_id": int64(1), "metric": "rack_temp_c", "value": 23.4, "recorded_at": now},
					{"id": int64(2), "device_id": int64(1), "metric": "power_kw", "value": 4.8, "recorded_at": now},
					{"id": int64(3), "device_id": int64(2), "metric": "rack_temp_c", "value": 21.9, "recorded_at": now},
				},
			},
		},
		Objects: make(map[string]DBObject),
	}
	ds.servers["db-demo-sqlite"] = &demoServer{
		Engine: EngineSQLite,
		Databases: map[string]*demoDatabase{
			"main": sqliteDB,
		},
		Users: map[string]*DBUser{
			"local_file": {
				Username: "local_file", Host: "localhost", Role: "owner", Superuser: true,
				Privileges: []PrivilegeRule{{Level: "global", Privileges: []string{"ALL"}}},
			},
		},
	}
}

func (ds *demoStore) listDatabases(profileID string, engine EngineType, defaultDB string) []DatabaseInfo {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, defaultDB)

	out := make([]DatabaseInfo, 0, len(srv.Databases))
	for _, db := range srv.Databases {
		var size int64
		views := 0
		for _, t := range db.Tables {
			size += estimateTableSize(t)
		}
		for _, obj := range db.Objects {
			if obj.Kind == "view" {
				views++
			}
		}
		out = append(out, DatabaseInfo{
			Name:        db.Name,
			SizeBytes:   size + 16384,
			TablesCount: len(db.Tables),
			ViewsCount:  views,
			Charset:     db.Charset,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

func (ds *demoStore) createDatabase(profileID string, engine EngineType, name, charset string) error {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, "")
	if _, exists := srv.Databases[name]; exists {
		return fmt.Errorf("database %q already exists", name)
	}
	if charset == "" {
		charset = "utf8mb4"
		if engine == EnginePostgres || engine == EngineSQLite {
			charset = "UTF8"
		}
	}
	srv.Databases[name] = &demoDatabase{
		Name:    name,
		Charset: charset,
		Tables:  make(map[string]*demoTable),
		Objects: make(map[string]DBObject),
	}
	return nil
}

func (ds *demoStore) renameDatabase(profileID string, engine EngineType, oldName, newName string) error {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, oldName)
	db, ok := srv.Databases[oldName]
	if !ok {
		return fmt.Errorf("database %q not found", oldName)
	}
	if _, exists := srv.Databases[newName]; exists {
		return fmt.Errorf("database %q already exists", newName)
	}
	delete(srv.Databases, oldName)
	db.Name = newName
	srv.Databases[newName] = db
	return nil
}

func (ds *demoStore) cloneDatabase(profileID string, engine EngineType, srcName, dstName string) error {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, srcName)
	src, ok := srv.Databases[srcName]
	if !ok {
		return fmt.Errorf("source database %q not found", srcName)
	}
	if _, exists := srv.Databases[dstName]; exists {
		return fmt.Errorf("target database %q already exists", dstName)
	}
	cloned := &demoDatabase{
		Name:    dstName,
		Charset: src.Charset,
		Tables:  make(map[string]*demoTable, len(src.Tables)),
		Objects: make(map[string]DBObject, len(src.Objects)),
	}
	for k, obj := range src.Objects {
		cloned.Objects[k] = obj
	}
	for tName, tbl := range src.Tables {
		cloned.Tables[tName] = cloneDemoTable(tbl, tName)
	}
	srv.Databases[dstName] = cloned
	return nil
}

func (ds *demoStore) dropDatabase(profileID string, engine EngineType, name string) error {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, "")
	if _, ok := srv.Databases[name]; !ok {
		return fmt.Errorf("database %q not found", name)
	}
	delete(srv.Databases, name)
	return nil
}

func (ds *demoStore) getSchemaSnapshot(profileID string, engine EngineType, dbName string) (SchemaSnapshot, error) {
	dbs := ds.listDatabases(profileID, engine, dbName)

	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, dbName)
	if dbName == "" && len(dbs) > 0 {
		dbName = dbs[0].Name
	}
	db, ok := srv.Databases[dbName]
	if !ok {
		if len(dbs) > 0 {
			dbName = dbs[0].Name
			db = srv.Databases[dbName]
		} else {
			return SchemaSnapshot{ProfileID: profileID, Databases: dbs}, nil
		}
	}

	snap := SchemaSnapshot{
		ProfileID:  profileID,
		Database:   dbName,
		Databases:  dbs,
		Tables:     make([]TableSchema, 0, len(db.Tables)),
		Views:      []DBObject{},
		Procedures: []DBObject{},
		Functions:  []DBObject{},
		Triggers:   []DBObject{},
		Events:     []DBObject{},
		Indexes:    []DBObject{},
	}

	idxNum := 0
	for _, tbl := range db.Tables {
		ts := tbl.Schema
		ts.RowCount = int64(len(tbl.Rows))
		ts.SizeBytes = estimateTableSize(tbl)
		if ts.PosX == 0 && ts.PosY == 0 {
			ts.PosX = float64(60 + (idxNum%3)*360)
			ts.PosY = float64(60 + (idxNum/3)*270)
		}
		idxNum++
		snap.Tables = append(snap.Tables, ts)
		for _, idx := range ts.Indexes {
			snap.Indexes = append(snap.Indexes, DBObject{
				Name:       idx.Name,
				Kind:       "index",
				Table:      ts.Name,
				Definition: fmt.Sprintf("CREATE INDEX %s ON %s (%s);", idx.Name, ts.Name, strings.Join(idx.Columns, ", ")),
			})
		}
	}
	sort.Slice(snap.Tables, func(i, j int) bool { return snap.Tables[i].Name < snap.Tables[j].Name })

	for _, obj := range db.Objects {
		switch obj.Kind {
		case "view":
			snap.Views = append(snap.Views, obj)
		case "procedure":
			snap.Procedures = append(snap.Procedures, obj)
		case "function":
			snap.Functions = append(snap.Functions, obj)
		case "trigger":
			snap.Triggers = append(snap.Triggers, obj)
		case "event":
			snap.Events = append(snap.Events, obj)
		case "index":
			snap.Indexes = append(snap.Indexes, obj)
		}
	}
	return snap, nil
}

func (ds *demoStore) saveTable(profileID string, engine EngineType, dbName string, schema TableSchema, isCreate bool) error {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, dbName)
	db, ok := srv.Databases[dbName]
	if !ok {
		return fmt.Errorf("database %q not found", dbName)
	}
	if len(schema.Columns) == 0 {
		return errors.New("table must define at least one column")
	}
	existing, exists := db.Tables[schema.Name]
	if isCreate && exists {
		return fmt.Errorf("table %q already exists", schema.Name)
	}
	if !exists {
		if schema.PosX == 0 && schema.PosY == 0 {
			schema.PosX = float64(80 + (len(db.Tables)%3)*350)
			schema.PosY = float64(80 + (len(db.Tables)/3)*260)
		}
		db.Tables[schema.Name] = &demoTable{
			Schema: schema,
			Rows:   []map[string]any{},
			NextID: 1,
		}
		return nil
	}
	if schema.PosX == 0 && existing.Schema.PosX != 0 {
		schema.PosX = existing.Schema.PosX
	}
	if schema.PosY == 0 && existing.Schema.PosY != 0 {
		schema.PosY = existing.Schema.PosY
	}
	existing.Schema = schema
	return nil
}

func (ds *demoStore) renameTable(profileID string, engine EngineType, dbName, oldName, newName string) error {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, dbName)
	db, ok := srv.Databases[dbName]
	if !ok {
		return fmt.Errorf("database %q not found", dbName)
	}
	tbl, ok := db.Tables[oldName]
	if !ok {
		return fmt.Errorf("table %q not found", oldName)
	}
	if _, exists := db.Tables[newName]; exists {
		return fmt.Errorf("table %q already exists", newName)
	}
	delete(db.Tables, oldName)
	tbl.Schema.Name = newName
	db.Tables[newName] = tbl
	return nil
}

func (ds *demoStore) duplicateTable(profileID string, engine EngineType, dbName, srcName, dstName string, copyData bool) error {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, dbName)
	db, ok := srv.Databases[dbName]
	if !ok {
		return fmt.Errorf("database %q not found", dbName)
	}
	src, ok := db.Tables[srcName]
	if !ok {
		return fmt.Errorf("table %q not found", srcName)
	}
	if _, exists := db.Tables[dstName]; exists {
		return fmt.Errorf("table %q already exists", dstName)
	}
	dup := cloneDemoTable(src, dstName)
	dup.Schema.PosX += 60
	dup.Schema.PosY += 60
	if !copyData {
		dup.Rows = []map[string]any{}
		dup.NextID = 1
	}
	db.Tables[dstName] = dup
	return nil
}

func (ds *demoStore) dropTable(profileID string, engine EngineType, dbName, tableName string) error {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, dbName)
	db, ok := srv.Databases[dbName]
	if !ok {
		return fmt.Errorf("database %q not found", dbName)
	}
	if _, ok := db.Tables[tableName]; !ok {
		return fmt.Errorf("table %q not found", tableName)
	}
	delete(db.Tables, tableName)
	return nil
}

func (ds *demoStore) queryTableData(profileID string, engine EngineType, dbName, tableName string, q TableDataQuery) (TableDataResult, error) {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, dbName)
	srv.QueryHits++
	db, ok := srv.Databases[dbName]
	if !ok {
		return TableDataResult{}, fmt.Errorf("database %q not found", dbName)
	}
	tbl, ok := db.Tables[tableName]
	if !ok {
		return TableDataResult{}, fmt.Errorf("table %q not found", tableName)
	}

	pk := firstColName(tbl.Schema)
	search := strings.ToLower(strings.TrimSpace(q.Search))
	filterCol := strings.TrimSpace(q.FilterCol)
	filterVal := strings.ToLower(strings.TrimSpace(q.FilterVal))

	matched := make([]map[string]any, 0, len(tbl.Rows))
	for _, r := range tbl.Rows {
		if filterCol != "" && filterVal != "" {
			cell := strings.ToLower(formatVal(r[filterCol]))
			if !strings.Contains(cell, filterVal) {
				continue
			}
		}
		if search != "" {
			hit := false
			for _, v := range r {
				if strings.Contains(strings.ToLower(formatVal(v)), search) {
					hit = true
					break
				}
			}
			if !hit {
				continue
			}
		}
		cp := make(map[string]any, len(r))
		for k, v := range r {
			cp[k] = v
		}
		matched = append(matched, cp)
	}

	sortBy := strings.TrimSpace(q.SortBy)
	if sortBy != "" {
		desc := strings.EqualFold(q.SortDir, "DESC")
		sort.SliceStable(matched, func(i, j int) bool {
			cmp := compareValues(matched[i][sortBy], matched[j][sortBy])
			if desc {
				return cmp > 0
			}
			return cmp < 0
		})
	}

	total := len(matched)
	limit := q.Limit
	if limit <= 0 || limit > 1000 {
		limit = 100
	}
	offset := max(0, q.Offset)
	if offset >= total {
		matched = []map[string]any{}
	} else {
		end := min(total, offset+limit)
		matched = matched[offset:end]
	}

	return TableDataResult{
		Table:      tableName,
		PrimaryKey: pk,
		Columns:    tbl.Schema.Columns,
		Rows:       matched,
		TotalCount: total,
	}, nil
}

func (ds *demoStore) insertRows(profileID string, engine EngineType, dbName, tableName string, rows []map[string]any) (int, error) {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, dbName)
	srv.QueryHits++
	db, ok := srv.Databases[dbName]
	if !ok {
		return 0, fmt.Errorf("database %q not found", dbName)
	}
	tbl, ok := db.Tables[tableName]
	if !ok {
		return 0, fmt.Errorf("table %q not found", tableName)
	}

	inserted := 0
	for _, in := range rows {
		rec := make(map[string]any, len(tbl.Schema.Columns))
		for _, col := range tbl.Schema.Columns {
			val, has := in[col.Name]
			if (!has || val == nil || val == "") && col.AutoIncrement {
				rec[col.Name] = tbl.NextID
				tbl.NextID++
				continue
			}
			if !has && col.DefaultValue != "" {
				def := strings.Trim(col.DefaultValue, "'")
				if strings.EqualFold(def, "NOW()") || strings.Contains(strings.ToLower(def), "datetime") || strings.EqualFold(def, "CURRENT_TIMESTAMP") {
					rec[col.Name] = time.Now().UTC().Format("2006-01-02 15:04:05")
				} else {
					rec[col.Name] = coerceScalar(def)
				}
				continue
			}
			rec[col.Name] = val
			if col.AutoIncrement {
				if idNum, err := strconv.ParseInt(formatVal(val), 10, 64); err == nil && idNum >= tbl.NextID {
					tbl.NextID = idNum + 1
				}
			}
		}
		tbl.Rows = append(tbl.Rows, rec)
		inserted++
	}
	return inserted, nil
}

func (ds *demoStore) updateRow(profileID string, engine EngineType, dbName, tableName, pkCol string, pkVal any, values map[string]any) error {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, dbName)
	srv.QueryHits++
	db, ok := srv.Databases[dbName]
	if !ok {
		return fmt.Errorf("database %q not found", dbName)
	}
	tbl, ok := db.Tables[tableName]
	if !ok {
		return fmt.Errorf("table %q not found", tableName)
	}
	if pkCol == "" {
		pkCol = firstColName(tbl.Schema)
	}
	target := formatVal(pkVal)
	for _, r := range tbl.Rows {
		if formatVal(r[pkCol]) == target {
			for k, v := range values {
				r[k] = v
			}
			return nil
		}
	}
	return fmt.Errorf("record %s=%s not found", pkCol, target)
}

func (ds *demoStore) deleteRows(profileID string, engine EngineType, dbName, tableName, pkCol string, pkVals []any) (int, error) {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, dbName)
	srv.QueryHits++
	db, ok := srv.Databases[dbName]
	if !ok {
		return 0, fmt.Errorf("database %q not found", dbName)
	}
	tbl, ok := db.Tables[tableName]
	if !ok {
		return 0, fmt.Errorf("table %q not found", tableName)
	}
	if pkCol == "" {
		pkCol = firstColName(tbl.Schema)
	}
	targets := make(map[string]bool, len(pkVals))
	for _, v := range pkVals {
		targets[formatVal(v)] = true
	}
	kept := make([]map[string]any, 0, len(tbl.Rows))
	deleted := 0
	for _, r := range tbl.Rows {
		if targets[formatVal(r[pkCol])] {
			deleted++
		} else {
			kept = append(kept, r)
		}
	}
	tbl.Rows = kept
	return deleted, nil
}

var (
	reSelectFrom   = regexp.MustCompile(`(?is)\bFROM\s+["` + "`" + `]?([a-zA-Z0-9_]+)["` + "`" + `]?`)
	reWhereEq      = regexp.MustCompile(`(?is)\bWHERE\s+([a-zA-Z0-9_.]+)\s*=\s*'([^']*)'|\bWHERE\s+([a-zA-Z0-9_.]+)\s*=\s*([0-9.]+)`)
	reGroupBy      = regexp.MustCompile(`(?is)\bGROUP\s+BY\s+([a-zA-Z0-9_]+)`)
	reLimit        = regexp.MustCompile(`(?is)\bLIMIT\s+([0-9]+)`)
	reCreateTable  = regexp.MustCompile(`(?is)^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["` + "`" + `]?([a-zA-Z0-9_]+)["` + "`" + `]?\s*\((.+)\)`)
	reDropTable    = regexp.MustCompile(`(?is)^\s*DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?["` + "`" + `]?([a-zA-Z0-9_]+)["` + "`" + `]?`)
	reInsertValues = regexp.MustCompile(`(?is)^\s*INSERT\s+INTO\s+["` + "`" + `]?([a-zA-Z0-9_]+)["` + "`" + `]?\s*\(([^)]+)\)\s*VALUES\s*\((.+)\)\s*;?\s*$`)
	reUpdateSet    = regexp.MustCompile(`(?is)^\s*UPDATE\s+["` + "`" + `]?([a-zA-Z0-9_]+)["` + "`" + `]?\s+SET\s+(.+?)(?:\s+WHERE\s+([a-zA-Z0-9_]+)\s*=\s*'?([^';\s]+)'?)?\s*;?\s*$`)
	reDeleteWhere  = regexp.MustCompile(`(?is)^\s*DELETE\s+FROM\s+["` + "`" + `]?([a-zA-Z0-9_]+)["` + "`" + `]?(?:\s+WHERE\s+([a-zA-Z0-9_]+)\s*=\s*'?([^';\s]+)'?)?`)
)

func (ds *demoStore) execSQL(profileID string, engine EngineType, dbName, rawSQL string, explainOnly bool) (QueryResult, error) {
	start := time.Now()
	trimmed := strings.TrimSpace(rawSQL)
	if trimmed == "" {
		return QueryResult{}, errors.New("SQL query cannot be empty")
	}

	upper := strings.ToUpper(trimmed)
	if strings.HasPrefix(upper, "EXPLAIN ") {
		explainOnly = true
		trimmed = strings.TrimSpace(trimmed[len("EXPLAIN "):])
		if strings.HasPrefix(strings.ToUpper(trimmed), "ANALYZE ") {
			trimmed = strings.TrimSpace(trimmed[len("ANALYZE "):])
		}
		upper = strings.ToUpper(trimmed)
	}

	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, dbName)
	srv.QueryHits++
	db, ok := srv.Databases[dbName]
	if !ok {
		for _, candidate := range srv.Databases {
			db = candidate
			break
		}
		if db == nil {
			return QueryResult{}, fmt.Errorf("database %q not found", dbName)
		}
	}

	if explainOnly {
		plan, notes := buildExplainPlan(engine, trimmed, db)
		return QueryResult{
			SQL:              rawSQL,
			Columns:          []string{"step", "plan_node"},
			Rows:             planToRows(plan),
			DurationMs:       max(1, time.Since(start).Milliseconds()),
			ExplainPlan:      plan,
			PerformanceNotes: notes,
			ExecutedAt:       time.Now().UTC().Format(time.RFC3339),
		}, nil
	}

	// SHOW TABLES / SHOW DATABASES convenience
	if strings.HasPrefix(upper, "SHOW TABLES") {
		rows := make([]map[string]any, 0, len(db.Tables))
		for tName, t := range db.Tables {
			rows = append(rows, map[string]any{"table_name": tName, "rows": len(t.Rows), "engine": t.Schema.Engine})
		}
		sort.Slice(rows, func(i, j int) bool { return formatVal(rows[i]["table_name"]) < formatVal(rows[j]["table_name"]) })
		return QueryResult{
			SQL:        rawSQL,
			Columns:    []string{"table_name", "rows", "engine"},
			Rows:       rows,
			DurationMs: max(1, time.Since(start).Milliseconds()),
			ExecutedAt: time.Now().UTC().Format(time.RFC3339),
		}, nil
	}
	if strings.HasPrefix(upper, "SHOW DATABASES") {
		rows := make([]map[string]any, 0, len(srv.Databases))
		for name, d := range srv.Databases {
			rows = append(rows, map[string]any{"database": name, "tables": len(d.Tables), "charset": d.Charset})
		}
		return QueryResult{
			SQL:        rawSQL,
			Columns:    []string{"database", "tables", "charset"},
			Rows:       rows,
			DurationMs: max(1, time.Since(start).Milliseconds()),
			ExecutedAt: time.Now().UTC().Format(time.RFC3339),
		}, nil
	}

	// CREATE TABLE
	if m := reCreateTable.FindStringSubmatch(trimmed); len(m) == 3 {
		tName := m[1]
		cols := parseColumnsFromDDL(m[2])
		db.Tables[tName] = &demoTable{
			Schema: TableSchema{
				Name:    tName,
				Engine:  string(engine),
				Columns: cols,
				PosX:    float64(90 + (len(db.Tables)%3)*340),
				PosY:    float64(90 + (len(db.Tables)/3)*250),
			},
			Rows:   []map[string]any{},
			NextID: 1,
		}
		return QueryResult{
			SQL:          rawSQL,
			RowsAffected: 0,
			DurationMs:   max(1, time.Since(start).Milliseconds()),
			ExecutedAt:   time.Now().UTC().Format(time.RFC3339),
		}, nil
	}

	// DROP TABLE
	if m := reDropTable.FindStringSubmatch(trimmed); len(m) == 2 {
		delete(db.Tables, m[1])
		return QueryResult{
			SQL:          rawSQL,
			RowsAffected: 0,
			DurationMs:   max(1, time.Since(start).Milliseconds()),
			ExecutedAt:   time.Now().UTC().Format(time.RFC3339),
		}, nil
	}

	// INSERT INTO
	if m := reInsertValues.FindStringSubmatch(trimmed); len(m) == 4 {
		tName := m[1]
		tbl, exists := db.Tables[tName]
		if !exists {
			return QueryResult{}, fmt.Errorf("table %q does not exist", tName)
		}
		colParts := strings.Split(m[2], ",")
		valParts := splitSQLTuple(m[3])
		rec := make(map[string]any)
		for i, c := range colParts {
			col := strings.Trim(strings.TrimSpace(c), "\"`")
			if i < len(valParts) {
				v := strings.TrimSpace(valParts[i])
				if strings.EqualFold(v, "NULL") {
					rec[col] = nil
				} else {
					rec[col] = coerceScalar(strings.Trim(v, "'"))
				}
			}
		}
		for _, col := range tbl.Schema.Columns {
			if _, ok := rec[col.Name]; !ok && col.AutoIncrement {
				rec[col.Name] = tbl.NextID
				tbl.NextID++
			}
		}
		tbl.Rows = append(tbl.Rows, rec)
		return QueryResult{
			SQL:          rawSQL,
			RowsAffected: 1,
			DurationMs:   max(1, time.Since(start).Milliseconds()),
			ExecutedAt:   time.Now().UTC().Format(time.RFC3339),
		}, nil
	}

	// UPDATE SET ... [WHERE ...]
	if m := reUpdateSet.FindStringSubmatch(trimmed); len(m) >= 3 {
		tName := m[1]
		tbl, exists := db.Tables[tName]
		if !exists {
			return QueryResult{}, fmt.Errorf("table %q does not exist", tName)
		}
		assignments := splitSQLTuple(m[2])
		updates := make(map[string]any, len(assignments))
		for _, pair := range assignments {
			eq := strings.Index(pair, "=")
			if eq < 0 {
				continue
			}
			col := strings.Trim(strings.TrimSpace(pair[:eq]), "\"`")
			valRaw := strings.TrimSpace(pair[eq+1:])
			if strings.EqualFold(valRaw, "NULL") {
				updates[col] = nil
			} else {
				updates[col] = coerceScalar(strings.Trim(valRaw, "'"))
			}
		}
		var updated int64
		for _, r := range tbl.Rows {
			if m[3] != "" && formatVal(r[m[3]]) != m[4] {
				continue
			}
			for k, v := range updates {
				r[k] = v
			}
			updated++
		}
		return QueryResult{
			SQL:          rawSQL,
			RowsAffected: updated,
			DurationMs:   max(1, time.Since(start).Milliseconds()),
			ExecutedAt:   time.Now().UTC().Format(time.RFC3339),
		}, nil
	}

	// DELETE FROM
	if m := reDeleteWhere.FindStringSubmatch(trimmed); len(m) >= 2 && strings.HasPrefix(upper, "DELETE") {
		tName := m[1]
		tbl, exists := db.Tables[tName]
		if !exists {
			return QueryResult{}, fmt.Errorf("table %q does not exist", tName)
		}
		if m[2] == "" {
			n := int64(len(tbl.Rows))
			tbl.Rows = []map[string]any{}
			return QueryResult{SQL: rawSQL, RowsAffected: n, DurationMs: 1, ExecutedAt: time.Now().UTC().Format(time.RFC3339)}, nil
		}
		kept := make([]map[string]any, 0, len(tbl.Rows))
		var removed int64
		for _, r := range tbl.Rows {
			if formatVal(r[m[2]]) == m[3] {
				removed++
			} else {
				kept = append(kept, r)
			}
		}
		tbl.Rows = kept
		return QueryResult{SQL: rawSQL, RowsAffected: removed, DurationMs: 1, ExecutedAt: time.Now().UTC().Format(time.RFC3339)}, nil
	}

	// SELECT
	if strings.HasPrefix(upper, "SELECT") {
		m := reSelectFrom.FindStringSubmatch(trimmed)
		if len(m) < 2 {
			return QueryResult{
				SQL:        rawSQL,
				Columns:    []string{"result"},
				Rows:       []map[string]any{{"result": "1"}},
				DurationMs: 1,
				ExecutedAt: time.Now().UTC().Format(time.RFC3339),
			}, nil
		}
		tName := m[1]
		tbl, exists := db.Tables[tName]
		if !exists {
			return QueryResult{}, fmt.Errorf("relation %q does not exist in %s", tName, db.Name)
		}

		var wCol, wVal string
		if wm := reWhereEq.FindStringSubmatch(trimmed); len(wm) == 5 {
			if wm[1] != "" {
				wCol, wVal = cleanColRef(wm[1]), wm[2]
			} else {
				wCol, wVal = cleanColRef(wm[3]), wm[4]
			}
		}

		filtered := make([]map[string]any, 0, len(tbl.Rows))
		for _, r := range tbl.Rows {
			if wCol != "" && !strings.EqualFold(formatVal(r[wCol]), wVal) {
				continue
			}
			cp := make(map[string]any, len(r))
			for k, v := range r {
				cp[k] = v
			}
			filtered = append(filtered, cp)
		}

		// GROUP BY COUNT(*) support
		if gm := reGroupBy.FindStringSubmatch(trimmed); len(gm) == 2 && strings.Contains(upper, "COUNT(") {
			gCol := cleanColRef(gm[1])
			counts := make(map[string]int64)
			for _, r := range filtered {
				counts[formatVal(r[gCol])]++
			}
			aggRows := make([]map[string]any, 0, len(counts))
			for k, cnt := range counts {
				aggRows = append(aggRows, map[string]any{gCol: k, "total_count": cnt})
			}
			sort.Slice(aggRows, func(i, j int) bool {
				return compareValues(aggRows[i]["total_count"], aggRows[j]["total_count"]) > 0
			})
			return QueryResult{
				SQL:        rawSQL,
				Columns:    []string{gCol, "total_count"},
				Rows:       aggRows,
				DurationMs: max(1, time.Since(start).Milliseconds()),
				ExecutedAt: time.Now().UTC().Format(time.RFC3339),
			}, nil
		}

		limit := 200
		if lm := reLimit.FindStringSubmatch(trimmed); len(lm) == 2 {
			if v, err := strconv.Atoi(lm[1]); err == nil && v > 0 {
				limit = v
			}
		}
		if len(filtered) > limit {
			filtered = filtered[:limit]
		}

		cols := make([]string, len(tbl.Schema.Columns))
		for i, c := range tbl.Schema.Columns {
			cols[i] = c.Name
		}
		_, notes := buildExplainPlan(engine, trimmed, db)
		return QueryResult{
			SQL:              rawSQL,
			Columns:          cols,
			Rows:             filtered,
			RowsAffected:     int64(len(filtered)),
			DurationMs:       max(1, time.Since(start).Milliseconds()),
			PerformanceNotes: notes,
			ExecutedAt:       time.Now().UTC().Format(time.RFC3339),
		}, nil
	}

	// Generic DDL / statement acknowledgement
	return QueryResult{
		SQL:          rawSQL,
		Columns:      []string{"status"},
		Rows:         []map[string]any{{"status": "Statement executed"}},
		RowsAffected: 0,
		DurationMs:   max(1, time.Since(start).Milliseconds()),
		ExecutedAt:   time.Now().UTC().Format(time.RFC3339),
	}, nil
}

func (ds *demoStore) upsertObject(profileID string, engine EngineType, dbName string, obj DBObject) error {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, dbName)
	db, ok := srv.Databases[dbName]
	if !ok {
		return fmt.Errorf("database %q not found", dbName)
	}
	if obj.CreatedAt == "" {
		obj.CreatedAt = time.Now().UTC().Format("2006-01-02")
	}
	if obj.Kind == "index" && obj.Table != "" {
		if tbl, exists := db.Tables[obj.Table]; exists {
			tbl.Schema.Indexes = append(tbl.Schema.Indexes, IndexDef{
				Name:    obj.Name,
				Columns: []string{"id"},
				Method:  "btree",
			})
			return nil
		}
	}
	db.Objects[obj.Kind+":"+obj.Name] = obj
	return nil
}

func (ds *demoStore) dropObject(profileID string, engine EngineType, dbName, kind, name string) error {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, dbName)
	db, ok := srv.Databases[dbName]
	if !ok {
		return fmt.Errorf("database %q not found", dbName)
	}
	if kind == "index" {
		for _, tbl := range db.Tables {
			kept := make([]IndexDef, 0, len(tbl.Schema.Indexes))
			for _, idx := range tbl.Schema.Indexes {
				if idx.Name != name {
					kept = append(kept, idx)
				}
			}
			tbl.Schema.Indexes = kept
		}
	}
	delete(db.Objects, kind+":"+name)
	return nil
}

func (ds *demoStore) listUsers(profileID string, engine EngineType) []DBUser {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, "")
	out := make([]DBUser, 0, len(srv.Users))
	for _, u := range srv.Users {
		out = append(out, *u)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Username < out[j].Username })
	return out
}

func (ds *demoStore) upsertUser(profileID string, engine EngineType, user DBUser) error {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, "")
	if user.Host == "" {
		user.Host = "%"
	}
	if existing, ok := srv.Users[user.Username]; ok && len(user.Privileges) == 0 {
		user.Privileges = existing.Privileges
	}
	srv.Users[user.Username] = &user
	return nil
}

func (ds *demoStore) deleteUser(profileID string, engine EngineType, username string) error {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, "")
	delete(srv.Users, username)
	return nil
}

func (ds *demoStore) dumpDatabaseSQL(profileID string, engine EngineType, dbName, kind string) (string, error) {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, dbName)
	db, ok := srv.Databases[dbName]
	if !ok {
		return "", fmt.Errorf("database %q not found", dbName)
	}

	var b strings.Builder
	fmt.Fprintf(&b, "-- Zuno Database Manager %s Backup\n", strings.ToUpper(kind))
	fmt.Fprintf(&b, "-- Engine: %s | Database: %s | Timestamp: %s\n\n", engine, dbName, time.Now().UTC().Format(time.RFC3339))

	tNames := make([]string, 0, len(db.Tables))
	for k := range db.Tables {
		tNames = append(tNames, k)
	}
	sort.Strings(tNames)

	for _, tName := range tNames {
		tbl := db.Tables[tName]
		if kind != "incremental" {
			colDefs := make([]string, len(tbl.Schema.Columns))
			for i, c := range tbl.Schema.Columns {
				pk := ""
				if c.PrimaryKey {
					pk = " PRIMARY KEY"
				}
				colDefs[i] = fmt.Sprintf("  %s %s%s", c.Name, c.Type, pk)
			}
			fmt.Fprintf(&b, "CREATE TABLE IF NOT EXISTS %s (\n%s\n);\n", tName, strings.Join(colDefs, ",\n"))
		}
		colNames := make([]string, len(tbl.Schema.Columns))
		for i, c := range tbl.Schema.Columns {
			colNames[i] = c.Name
		}
		for _, r := range tbl.Rows {
			vals := make([]string, len(colNames))
			for i, c := range colNames {
				vals[i] = sqlLiteral(r[c])
			}
			fmt.Fprintf(&b, "INSERT INTO %s (%s) VALUES (%s);\n", tName, strings.Join(colNames, ", "), strings.Join(vals, ", "))
		}
		b.WriteString("\n")
	}
	return b.String(), nil
}

func (ds *demoStore) restoreSQL(profileID string, engine EngineType, dbName, sqlScript string) (int, error) {
	stmts := strings.Split(sqlScript, ";\n")
	applied := 0
	for _, stmt := range stmts {
		clean := strings.TrimSpace(stmt)
		if clean == "" || strings.HasPrefix(clean, "--") {
			continue
		}
		// Strip leading comment lines inside chunk
		lines := strings.Split(clean, "\n")
		var sqlLines []string
		for _, ln := range lines {
			if !strings.HasPrefix(strings.TrimSpace(ln), "--") {
				sqlLines = append(sqlLines, ln)
			}
		}
		finalStmt := strings.TrimSpace(strings.Join(sqlLines, "\n"))
		if finalStmt == "" {
			continue
		}
		if _, err := ds.execSQL(profileID, engine, dbName, finalStmt, false); err == nil {
			applied++
		}
	}
	return applied, nil
}

func (ds *demoStore) monitorSnapshot(profileID string, engine EngineType, dbName string) MonitorSnapshot {
	ds.mu.Lock()
	defer ds.mu.Unlock()
	srv := ds.ensureServerLocked(profileID, engine, dbName)
	db := srv.Databases[dbName]
	if db == nil {
		for _, candidate := range srv.Databases {
			db = candidate
			dbName = candidate.Name
			break
		}
	}

	tableSizes := make(map[string]int64)
	var totalBytes int64
	if db != nil {
		for tName, tbl := range db.Tables {
			sz := estimateTableSize(tbl)
			tableSizes[tName] = sz
			totalBytes += sz
		}
	}

	sec := float64(time.Now().Unix() % 60)
	wave := math.Sin(sec / 9.5)
	qps := math.Round((42.0+float64(srv.QueryHits%25)+wave*8.5)*10) / 10
	cpu := math.Round((18.5+math.Abs(wave)*14.2)*10) / 10

	running := []RunningQuery{
		{PID: 14820, User: "zuno_admin", Database: dbName, State: "active", DurationMs: 12, Slow: false, SQL: "SELECT id, hostname, status FROM servers WHERE status = 'online'"},
		{PID: 14904, User: "app_writer", Database: dbName, State: "idle in transaction", DurationMs: 84, Slow: false, SQL: "INSERT INTO audit_events (actor_id, action, severity) VALUES (1, 'SYNC', 'info')"},
	}
	slow := []RunningQuery{
		{PID: 13211, User: "bi_readonly", Database: dbName, State: "executing", DurationMs: 1840, Slow: true, SQL: "SELECT * FROM audit_events WHERE action LIKE '%PRIVILEGE%' ORDER BY created_at DESC"},
	}

	maxConn := 200
	activeConn := 14 + int(math.Abs(wave)*6)
	if engine == EngineSQLite {
		maxConn = 1
		activeConn = 1
	}

	return MonitorSnapshot{
		ProfileID:         profileID,
		Database:          dbName,
		ActiveConnections: activeConn,
		MaxConnections:    maxConn,
		QueriesPerSec:     qps,
		CacheHitRatio:     99.2,
		CPUPercent:        cpu,
		MemoryMB:          512 + totalBytes/(1024*1024),
		DatabaseSizeBytes: totalBytes + 32768,
		TableSizes:        tableSizes,
		RunningQueries:    running,
		SlowQueries:       slow,
		Timestamp:         time.Now().UTC().Format(time.RFC3339),
	}
}

func cloneDemoTable(src *demoTable, newName string) *demoTable {
	cols := append([]ColumnDef(nil), src.Schema.Columns...)
	fks := append([]ForeignKeyDef(nil), src.Schema.ForeignKeys...)
	idxs := append([]IndexDef(nil), src.Schema.Indexes...)
	rows := make([]map[string]any, len(src.Rows))
	for i, r := range src.Rows {
		cp := make(map[string]any, len(r))
		for k, v := range r {
			cp[k] = v
		}
		rows[i] = cp
	}
	sc := src.Schema
	sc.Name = newName
	sc.Columns = cols
	sc.ForeignKeys = fks
	sc.Indexes = idxs
	return &demoTable{
		Schema: sc,
		Rows:   rows,
		NextID: src.NextID,
	}
}

func estimateTableSize(t *demoTable) int64 {
	return int64(8192 + len(t.Rows)*len(t.Schema.Columns)*48)
}

func compareValues(a, b any) int {
	fa, errA := strconv.ParseFloat(formatVal(a), 64)
	fb, errB := strconv.ParseFloat(formatVal(b), 64)
	if errA == nil && errB == nil {
		if fa < fb {
			return -1
		}
		if fa > fb {
			return 1
		}
		return 0
	}
	sa := strings.ToLower(formatVal(a))
	sb := strings.ToLower(formatVal(b))
	return strings.Compare(sa, sb)
}

func buildExplainPlan(engine EngineType, sqlText string, db *demoDatabase) ([]string, []string) {
	up := strings.ToUpper(sqlText)
	tName := "table"
	rowEst := 100
	if m := reSelectFrom.FindStringSubmatch(sqlText); len(m) == 2 {
		tName = m[1]
		if tbl, ok := db.Tables[tName]; ok {
			rowEst = max(1, len(tbl.Rows))
		}
	}

	var plan []string
	var notes []string
	hasWhere := strings.Contains(up, "WHERE")

	switch engine {
	case EnginePostgres:
		if hasWhere {
			plan = append(plan, fmt.Sprintf("Index Scan using idx_%s_lookup on %s  (cost=0.14..8.16 rows=%d width=128) (actual time=0.04..0.18 ms)", tName, tName, rowEst))
		} else {
			plan = append(plan, fmt.Sprintf("Seq Scan on %s  (cost=0.00..14.00 rows=%d width=128) (actual time=0.02..0.31 ms)", tName, rowEst))
			notes = append(notes, "Sequential scan detected: add a WHERE predicate or B-Tree index for large tables.")
		}
		if strings.Contains(up, "JOIN") {
			plan = append(plan, "  -> Hash Join  (cost=4.20..22.80 rows=12 width=256)")
		}
		plan = append(plan, "Planning Time: 0.19 ms | Execution Time: 0.42 ms")
	case EngineSQLite:
		if hasWhere {
			plan = append(plan, fmt.Sprintf("SEARCH %s USING INDEX sqlite_autoindex_%s_1", tName, tName))
		} else {
			plan = append(plan, fmt.Sprintf("SCAN %s", tName))
		}
	default:
		accessType := "ALL"
		if hasWhere {
			accessType = "ref"
		}
		plan = append(plan, fmt.Sprintf("id=1 | select_type=SIMPLE | table=%s | type=%s | rows=%d | Extra=Using where", tName, accessType, rowEst))
	}

	if strings.Contains(up, "SELECT *") {
		notes = append(notes, "Projection uses SELECT *: specify needed columns to unlock covering-index optimizations.")
	}
	if len(notes) == 0 {
		notes = append(notes, "Buffer cache hit ratio > 99%; estimated query cost is optimal.")
	}
	return plan, notes
}

func planToRows(plan []string) []map[string]any {
	out := make([]map[string]any, len(plan))
	for i, line := range plan {
		out[i] = map[string]any{"step": i + 1, "plan_node": line}
	}
	return out
}

func parseColumnsFromDDL(body string) []ColumnDef {
	lines := strings.Split(body, ",")
	var cols []ColumnDef
	for _, raw := range lines {
		ln := strings.TrimSpace(raw)
		if ln == "" {
			continue
		}
		up := strings.ToUpper(ln)
		if strings.HasPrefix(up, "PRIMARY KEY") || strings.HasPrefix(up, "FOREIGN KEY") || strings.HasPrefix(up, "CONSTRAINT") || strings.HasPrefix(up, "INDEX") || strings.HasPrefix(up, "KEY ") {
			continue
		}
		parts := strings.Fields(ln)
		if len(parts) < 2 {
			continue
		}
		col := ColumnDef{
			Name:          strings.Trim(parts[0], "\"`"),
			Type:          parts[1],
			Nullable:      !strings.Contains(up, "NOT NULL"),
			PrimaryKey:    strings.Contains(up, "PRIMARY KEY"),
			AutoIncrement: strings.Contains(up, "AUTO_INCREMENT") || strings.Contains(up, "AUTOINCREMENT") || strings.Contains(up, "SERIAL"),
			Unique:        strings.Contains(up, "UNIQUE"),
		}
		cols = append(cols, col)
	}
	if len(cols) == 0 {
		cols = []ColumnDef{{Name: "id", Type: "INTEGER", PrimaryKey: true, AutoIncrement: true}}
	}
	return cols
}

func splitSQLTuple(s string) []string {
	var out []string
	var cur strings.Builder
	inQuote := false
	for i := 0; i < len(s); i++ {
		ch := s[i]
		if ch == '\'' {
			inQuote = !inQuote
			cur.WriteByte(ch)
			continue
		}
		if ch == ',' && !inQuote {
			out = append(out, cur.String())
			cur.Reset()
			continue
		}
		cur.WriteByte(ch)
	}
	if cur.Len() > 0 {
		out = append(out, cur.String())
	}
	return out
}

func cleanColRef(s string) string {
	if idx := strings.LastIndex(s, "."); idx >= 0 {
		s = s[idx+1:]
	}
	return strings.Trim(s, "\"`")
}
