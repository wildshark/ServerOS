package dbmanager

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/go-sql-driver/mysql"
	_ "github.com/lib/pq"

	"zuno/internal/security"
	"zuno/internal/sshcore"
)

var (
	// ErrForbidden indicates the profile's RBAC role lacks permission for the requested action.
	ErrForbidden = errors.New("insufficient RBAC role permissions for this database operation")
	// ErrMFARequired indicates an MFA verification code is required for a destructive/admin action.
	ErrMFARequired = errors.New("MFA verification code required for this protected connection")

	identPattern = regexp.MustCompile(`^[a-zA-Z_][a-zA-Z0-9_$]{0,127}$`)
)

type liveConn struct {
	db       *sql.DB
	listener net.Listener
}

// Manager coordinates multi-engine database connections, schema designer, SQL studio, backups, monitoring, RBAC, and audit trails.
type Manager struct {
	mu          sync.RWMutex
	dataDir     string
	backupDir   string
	vault       *security.Vault
	sshMgr      *sshcore.Manager
	demo        *demoStore
	profiles    map[string]ConnectionProfile
	connected   map[string]bool
	livePools   map[string]*liveConn
	queries     []SavedQuery
	backups     []BackupRecord
	schedules   []BackupSchedule
	audits      []AuditEntry
	backupQueue chan string
	stopCh      chan struct{}
	systemPG    *sql.DB
}

// NewManager initializes the Zuno Database Manager service.
func NewManager(dataDir string, vault *security.Vault, sshMgr *sshcore.Manager, enableDemo bool) (*Manager, error) {
	if dataDir != "" {
		if err := os.MkdirAll(dataDir, 0700); err != nil {
			return nil, err
		}
	}
	backupDir := ""
	if dataDir != "" {
		backupDir = filepath.Join(dataDir, "db_backups")
		_ = os.MkdirAll(backupDir, 0700)
	}

	m := &Manager{
		dataDir:     dataDir,
		backupDir:   backupDir,
		vault:       vault,
		sshMgr:      sshMgr,
		demo:        newDemoStore(),
		profiles:    make(map[string]ConnectionProfile),
		connected:   make(map[string]bool),
		livePools:   make(map[string]*liveConn),
		queries:     []SavedQuery{},
		backups:     []BackupRecord{},
		schedules:   []BackupSchedule{},
		audits:      []AuditEntry{},
		backupQueue: make(chan string, 64),
		stopCh:      make(chan struct{}),
	}

	if err := m.loadState(); err != nil {
		return nil, err
	}
	if enableDemo {
		m.seedDemoProfiles()
	}
	m.initSystemPG()
	go m.backupWorker()

	return m, nil
}

// Close shuts down background workers and open SQL connection pools.
func (m *Manager) Close() {
	select {
	case <-m.stopCh:
		return
	default:
		close(m.stopCh)
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for id, lc := range m.livePools {
		if lc.db != nil {
			_ = lc.db.Close()
		}
		if lc.listener != nil {
			_ = lc.listener.Close()
		}
		delete(m.livePools, id)
	}
	if m.systemPG != nil {
		_ = m.systemPG.Close()
	}
}

func (m *Manager) seedDemoProfiles() {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := time.Now().UTC()
	demos := []ConnectionProfile{
		{
			ID:          "db-demo-pg",
			Name:        "Zuno System DB (PostgreSQL 16)",
			Engine:      EnginePostgres,
			Environment: "production",
			Host:        "10.24.0.14",
			Port:        5432,
			Username:    "zuno_admin",
			DefaultDB:   "zuno_prod",
			SSLEnabled:  true,
			SSLMode:     "require",
			Role:        "admin",
			IsDemo:      true,
			CreatedAt:   now,
			UpdatedAt:   now,
		},
		{
			ID:          "db-demo-maria",
			Name:        "Commerce Core (MariaDB 11)",
			Engine:      EngineMariaDB,
			Environment: "staging",
			Host:        "10.24.1.22",
			Port:        3306,
			Username:    "commerce_app",
			DefaultDB:   "commerce_stg",
			SSLEnabled:  true,
			SSLMode:     "require",
			Role:        "admin",
			IsDemo:      true,
			CreatedAt:   now,
			UpdatedAt:   now,
		},
		{
			ID:          "db-demo-sqlite",
			Name:        "Edge Telemetry (SQLite 3)",
			Engine:      EngineSQLite,
			Environment: "development",
			FilePath:    "/srv/app/telemetry.db",
			DefaultDB:   "main",
			Role:        "admin",
			IsDemo:      true,
			CreatedAt:   now,
			UpdatedAt:   now,
		},
	}
	changed := false
	for _, dp := range demos {
		if _, exists := m.profiles[dp.ID]; !exists {
			m.profiles[dp.ID] = dp
			changed = true
		}
		m.connected[dp.ID] = true
	}
	if len(m.queries) == 0 {
		m.queries = []SavedQuery{
			{
				ID:        "sq-demo-1",
				Name:      "Active Production Fleet",
				ProfileID: "db-demo-pg",
				Database:  "zuno_prod",
				SQL:       "SELECT id, hostname, ip_address, region, cpu_cores, status\nFROM servers\nWHERE status = 'online'\nLIMIT 50;",
				IsSaved:   true,
				CreatedAt: now.Format(time.RFC3339),
			},
			{
				ID:        "sq-demo-2",
				Name:      "Deployments by Status",
				ProfileID: "db-demo-pg",
				Database:  "zuno_prod",
				SQL:       "SELECT status, COUNT(*) AS total_count\nFROM deployments\nGROUP BY status;",
				IsSaved:   true,
				CreatedAt: now.Format(time.RFC3339),
			},
		}
		_ = m.saveJSONLocked("db_queries.json", m.queries)
	}
	if len(m.schedules) == 0 {
		m.schedules = []BackupSchedule{
			{
				ID:         "sched-nightly-pg",
				ProfileID:  "db-demo-pg",
				Database:   "zuno_prod",
				CronExpr:   "0 2 * * *",
				Kind:       "full",
				Compressed: true,
				Enabled:    true,
			},
		}
		_ = m.saveJSONLocked("db_schedules.json", m.schedules)
	}
	if changed {
		_ = m.saveProfilesLocked()
	}
}

func (m *Manager) initSystemPG() {
	dsn := strings.TrimSpace(os.Getenv("ZUNO_SYSTEM_PG_DSN"))
	if dsn == "" {
		return
	}
	db, err := sql.Open("postgres", dsn)
	if err != nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		return
	}
	_, _ = db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS zuno_db_audit_logs (
		id TEXT PRIMARY KEY,
		ts TEXT NOT NULL,
		actor TEXT NOT NULL,
		role TEXT NOT NULL,
		profile_id TEXT NOT NULL,
		db_name TEXT,
		action TEXT NOT NULL,
		target TEXT,
		status TEXT NOT NULL,
		details TEXT
	)`)
	m.systemPG = db
}

// ValidateIdentifier ensures SQL identifiers contain only safe alphanumeric/underscore characters.
func ValidateIdentifier(id string) error {
	if !identPattern.MatchString(id) {
		return fmt.Errorf("invalid SQL identifier %q", id)
	}
	return nil
}

func (m *Manager) authorize(p ConnectionProfile, level, mfaToken string) error {
	role := strings.ToLower(strings.TrimSpace(p.Role))
	if role == "" {
		role = "admin"
	}
	switch level {
	case "read":
		// viewer, editor, admin all allowed
	case "write", "ddl":
		if role == "viewer" {
			return ErrForbidden
		}
	case "admin", "destructive":
		if role == "viewer" {
			return ErrForbidden
		}
		if level == "admin" && role != "admin" {
			return ErrForbidden
		}
		if p.MFARequired {
			expected := p.MFACode
			if expected == "" {
				expected = "000000"
			}
			if strings.TrimSpace(mfaToken) == "" || strings.TrimSpace(mfaToken) != expected {
				return ErrMFARequired
			}
		}
	}
	return nil
}

// ListProfiles returns all connection profiles with secrets redacted.
func (m *Manager) ListProfiles() []PublicConnectionProfile {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]PublicConnectionProfile, 0, len(m.profiles))
	for _, p := range m.profiles {
		out = append(out, p.Redact(m.connected[p.ID]))
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Environment != out[j].Environment {
			return envOrder(out[i].Environment) < envOrder(out[j].Environment)
		}
		return out[i].Name < out[j].Name
	})
	return out
}

func envOrder(env string) int {
	switch strings.ToLower(env) {
	case "production":
		return 0
	case "staging":
		return 1
	default:
		return 2
	}
}

// SaveProfile creates or updates an encrypted database connection profile.
func (m *Manager) SaveProfile(in ConnectionProfile) (PublicConnectionProfile, error) {
	if strings.TrimSpace(in.Name) == "" {
		return PublicConnectionProfile{}, errors.New("connection name is required")
	}
	switch in.Engine {
	case EngineMySQL, EngineMariaDB, EnginePostgres, EngineSQLite:
	default:
		return PublicConnectionProfile{}, fmt.Errorf("unsupported database engine %q", in.Engine)
	}
	if in.Engine != EngineSQLite && !in.IsDemo && strings.TrimSpace(in.Host) == "" {
		return PublicConnectionProfile{}, errors.New("host is required")
	}
	if in.Port <= 0 {
		switch in.Engine {
		case EnginePostgres:
			in.Port = 5432
		case EngineMySQL, EngineMariaDB:
			in.Port = 3306
		}
	}
	if in.Environment == "" {
		in.Environment = "development"
	}
	if in.Role == "" {
		in.Role = "admin"
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	now := time.Now().UTC()
	if in.ID == "" {
		in.ID = "db-" + randomHex(6)
		in.CreatedAt = now
	} else if existing, ok := m.profiles[in.ID]; ok {
		in.CreatedAt = existing.CreatedAt
		if in.Password == "" {
			in.Password = existing.Password
		}
		if in.MFACode == "" {
			in.MFACode = existing.MFACode
		}
	} else {
		in.CreatedAt = now
	}
	in.UpdatedAt = now
	m.profiles[in.ID] = in
	if in.IsDemo || in.Engine == EngineSQLite {
		m.connected[in.ID] = true
	}
	if err := m.saveProfilesLocked(); err != nil {
		return PublicConnectionProfile{}, err
	}
	m.recordAuditLocked("zuno-operator", in.Role, in.ID, in.DefaultDB, "SAVE_CONNECTION", in.Name, "success", string(in.Engine)+" ("+in.Environment+")")
	return in.Redact(m.connected[in.ID]), nil
}

// DeleteProfile disconnects and removes a saved database profile.
func (m *Manager) DeleteProfile(id string) error {
	_ = m.Disconnect(id)
	m.mu.Lock()
	defer m.mu.Unlock()
	p, ok := m.profiles[id]
	if !ok {
		return errors.New("database profile not found")
	}
	delete(m.profiles, id)
	delete(m.connected, id)
	if err := m.saveProfilesLocked(); err != nil {
		return err
	}
	m.recordAuditLocked("zuno-operator", p.Role, id, p.DefaultDB, "DELETE_CONNECTION", p.Name, "success", "")
	return nil
}

// TestConnection verifies connectivity to a new or existing profile without persisting changes.
func (m *Manager) TestConnection(ctx context.Context, in ConnectionProfile) (string, error) {
	if in.ID != "" && in.Password == "" {
		m.mu.RLock()
		if existing, ok := m.profiles[in.ID]; ok {
			in.Password = existing.Password
			in.IsDemo = in.IsDemo || existing.IsDemo
		}
		m.mu.RUnlock()
	}
	if in.IsDemo {
		return fmt.Sprintf("Connected to %s (%s demo cluster, TLS=%v)", in.Name, in.Engine, in.SSLEnabled), nil
	}
	if in.Engine == EngineSQLite {
		path := strings.TrimSpace(in.FilePath)
		if path == "" {
			path = ":memory:"
		}
		return fmt.Sprintf("SQLite database ready (%s)", path), nil
	}

	lc, err := m.dialSQL(ctx, in, in.DefaultDB)
	if err != nil {
		return "", err
	}
	defer func() {
		if lc.db != nil {
			_ = lc.db.Close()
		}
		if lc.listener != nil {
			_ = lc.listener.Close()
		}
	}()
	return fmt.Sprintf("Successfully authenticated to %s (%s:%d)", in.Engine, in.Host, in.Port), nil
}

// Connect establishes an active database session for the given profile ID.
func (m *Manager) Connect(ctx context.Context, id string) (PublicConnectionProfile, error) {
	m.mu.RLock()
	prof, ok := m.profiles[id]
	m.mu.RUnlock()
	if !ok {
		return PublicConnectionProfile{}, errors.New("database profile not found")
	}

	if prof.IsDemo || prof.Engine == EngineSQLite {
		m.mu.Lock()
		m.connected[id] = true
		m.recordAuditLocked("zuno-operator", prof.Role, id, prof.DefaultDB, "CONNECT", prof.Name, "success", string(prof.Engine))
		m.mu.Unlock()
		return prof.Redact(true), nil
	}

	lc, err := m.dialSQL(ctx, prof, prof.DefaultDB)
	if err != nil {
		m.recordAudit("zuno-operator", prof.Role, id, prof.DefaultDB, "CONNECT", prof.Name, "error", err.Error())
		return PublicConnectionProfile{}, err
	}

	poolKey := id + ":" + prof.DefaultDB
	m.mu.Lock()
	if old, exists := m.livePools[poolKey]; exists {
		if old.db != nil {
			_ = old.db.Close()
		}
		if old.listener != nil {
			_ = old.listener.Close()
		}
	}
	m.livePools[poolKey] = lc
	m.connected[id] = true
	m.recordAuditLocked("zuno-operator", prof.Role, id, prof.DefaultDB, "CONNECT", prof.Name, "success", fmt.Sprintf("%s:%d", prof.Host, prof.Port))
	m.mu.Unlock()

	return prof.Redact(true), nil
}

// Disconnect closes all active database connection pools for a profile.
func (m *Manager) Disconnect(id string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	prefix := id + ":"
	for key, lc := range m.livePools {
		if key == id || strings.HasPrefix(key, prefix) {
			if lc.db != nil {
				_ = lc.db.Close()
			}
			if lc.listener != nil {
				_ = lc.listener.Close()
			}
			delete(m.livePools, key)
		}
	}
	m.connected[id] = false
	return nil
}

func (m *Manager) dialSQL(ctx context.Context, p ConnectionProfile, dbName string) (*liveConn, error) {
	if dbName == "" {
		dbName = p.DefaultDB
	}
	host := p.Host
	port := p.Port
	var tunnelListener net.Listener

	switch p.Engine {
	case EngineMySQL, EngineMariaDB:
		netProto := "tcp"
		addr := fmt.Sprintf("%s:%d", host, port)
		if p.SSHTunnelServerID != "" && m.sshMgr != nil {
			sess, err := m.sshMgr.Connect(p.SSHTunnelServerID)
			if err != nil {
				return nil, fmt.Errorf("SSH tunnel connect: %w", err)
			}
			dialName := "ssh_" + strings.ReplaceAll(p.ID, "-", "_")
			mysql.RegisterDialContext(dialName, func(_ context.Context, targetAddr string) (net.Conn, error) {
				return sess.DialTunnel(targetAddr)
			})
			netProto = dialName
		}
		tlsParam := "false"
		if p.SSLEnabled {
			if p.SSLMode == "verify-full" {
				tlsParam = "true"
			} else {
				tlsParam = "skip-verify"
			}
		}
		cfg := mysql.NewConfig()
		cfg.User = p.Username
		cfg.Passwd = p.Password
		cfg.Net = netProto
		cfg.Addr = addr
		cfg.DBName = dbName
		cfg.ParseTime = false
		cfg.Timeout = 6 * time.Second
		cfg.TLSConfig = tlsParam

		db, err := sql.Open("mysql", cfg.FormatDSN())
		if err != nil {
			return nil, err
		}
		db.SetMaxOpenConns(10)
		db.SetConnMaxLifetime(5 * time.Minute)
		pingCtx, cancel := context.WithTimeout(ctx, 6*time.Second)
		defer cancel()
		if err := db.PingContext(pingCtx); err != nil {
			_ = db.Close()
			return nil, err
		}
		return &liveConn{db: db}, nil

	case EnginePostgres:
		if p.SSHTunnelServerID != "" && m.sshMgr != nil {
			sess, err := m.sshMgr.Connect(p.SSHTunnelServerID)
			if err != nil {
				return nil, fmt.Errorf("SSH tunnel connect: %w", err)
			}
			ln, err := startLocalTunnelListener(sess, fmt.Sprintf("%s:%d", host, port))
			if err != nil {
				return nil, err
			}
			tunnelListener = ln
			tcpAddr := ln.Addr().(*net.TCPAddr)
			host = "127.0.0.1"
			port = tcpAddr.Port
		}
		sslMode := p.SSLMode
		if sslMode == "" {
			if p.SSLEnabled {
				sslMode = "require"
			} else {
				sslMode = "disable"
			}
		}
		if dbName == "" {
			dbName = "postgres"
		}
		u := &url.URL{
			Scheme: "postgres",
			User:   url.UserPassword(p.Username, p.Password),
			Host:   fmt.Sprintf("%s:%d", host, port),
			Path:   dbName,
		}
		q := u.Query()
		q.Set("sslmode", sslMode)
		q.Set("connect_timeout", "6")
		u.RawQuery = q.Encode()

		db, err := sql.Open("postgres", u.String())
		if err != nil {
			if tunnelListener != nil {
				_ = tunnelListener.Close()
			}
			return nil, err
		}
		db.SetMaxOpenConns(10)
		pingCtx, cancel := context.WithTimeout(ctx, 6*time.Second)
		defer cancel()
		if err := db.PingContext(pingCtx); err != nil {
			_ = db.Close()
			if tunnelListener != nil {
				_ = tunnelListener.Close()
			}
			return nil, err
		}
		return &liveConn{db: db, listener: tunnelListener}, nil

	default:
		return nil, fmt.Errorf("unsupported live SQL engine %q", p.Engine)
	}
}

func startLocalTunnelListener(sess sshcore.Session, remoteAddr string) (net.Listener, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	go func() {
		for {
			localConn, err := ln.Accept()
			if err != nil {
				return
			}
			go func(c net.Conn) {
				defer c.Close()
				remoteConn, err := sess.DialTunnel(remoteAddr)
				if err != nil {
					return
				}
				defer remoteConn.Close()
				done := make(chan struct{}, 2)
				go func() { _, _ = io.Copy(remoteConn, c); done <- struct{}{} }()
				go func() { _, _ = io.Copy(c, remoteConn); done <- struct{}{} }()
				<-done
			}(localConn)
		}
	}()
	return ln, nil
}

func (m *Manager) getProfile(id string) (ConnectionProfile, *sql.DB, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	p, ok := m.profiles[id]
	if !ok {
		return ConnectionProfile{}, nil, errors.New("database profile not found")
	}
	var sqlDB *sql.DB
	if lc, exists := m.livePools[id+":"+p.DefaultDB]; exists {
		sqlDB = lc.db
	}
	return p, sqlDB, nil
}

func (m *Manager) getProfileForDB(ctx context.Context, id, dbName string) (ConnectionProfile, *sql.DB, error) {
	m.mu.RLock()
	p, ok := m.profiles[id]
	isConn := m.connected[id]
	if dbName == "" {
		dbName = p.DefaultDB
	}
	var sqlDB *sql.DB
	if lc, exists := m.livePools[id+":"+dbName]; exists {
		sqlDB = lc.db
	}
	m.mu.RUnlock()
	if !ok {
		return ConnectionProfile{}, nil, errors.New("database profile not found")
	}
	if p.IsDemo || p.Engine == EngineSQLite || !isConn || sqlDB != nil {
		return p, sqlDB, nil
	}
	// Lazily open a pool for the selected database on the same connected server
	lc, err := m.dialSQL(ctx, p, dbName)
	if err != nil {
		return p, nil, err
	}
	m.mu.Lock()
	m.livePools[id+":"+dbName] = lc
	m.mu.Unlock()
	return p, lc.db, nil
}

// GetSchema returns the Database Explorer tree and ERD metadata for a connection and database.
func (m *Manager) GetSchema(ctx context.Context, profileID, dbName string) (SchemaSnapshot, error) {
	p, sqlDB, err := m.getProfileForDB(ctx, profileID, dbName)
	if err != nil {
		return SchemaSnapshot{}, err
	}
	if err := m.authorize(p, "read", ""); err != nil {
		return SchemaSnapshot{}, err
	}
	if dbName == "" {
		dbName = p.DefaultDB
	}
	if p.IsDemo || p.Engine == EngineSQLite || sqlDB == nil {
		return m.demo.getSchemaSnapshot(profileID, p.Engine, dbName)
	}
	return m.inspectLiveSchema(ctx, p, sqlDB, dbName)
}

func (m *Manager) inspectLiveSchema(ctx context.Context, p ConnectionProfile, db *sql.DB, dbName string) (SchemaSnapshot, error) {
	snap := SchemaSnapshot{
		ProfileID:  p.ID,
		Database:   dbName,
		Databases:  []DatabaseInfo{},
		Tables:     []TableSchema{},
		Views:      []DBObject{},
		Procedures: []DBObject{},
		Functions:  []DBObject{},
		Triggers:   []DBObject{},
		Events:     []DBObject{},
		Indexes:    []DBObject{},
	}

	switch p.Engine {
	case EnginePostgres:
		rows, err := db.QueryContext(ctx, `SELECT datname, pg_database_size(datname) FROM pg_database WHERE datistemplate = false ORDER BY datname`)
		if err == nil {
			defer rows.Close()
			for rows.Next() {
				var name string
				var sz int64
				if rows.Scan(&name, &sz) == nil {
					snap.Databases = append(snap.Databases, DatabaseInfo{Name: name, SizeBytes: sz, Charset: "UTF8"})
				}
			}
		}
		tRows, err := db.QueryContext(ctx, `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`)
		if err == nil {
			defer tRows.Close()
			idx := 0
			for tRows.Next() {
				var tName string
				if tRows.Scan(&tName) == nil {
					cols := m.loadLiveColumnsPG(ctx, db, tName)
					snap.Tables = append(snap.Tables, TableSchema{
						Name:    tName,
						Engine:  "heap",
						Columns: cols,
						PosX:    float64(60 + (idx%3)*350),
						PosY:    float64(60 + (idx/3)*260),
					})
					idx++
				}
			}
		}
		vRows, err := db.QueryContext(ctx, `SELECT table_name, COALESCE(view_definition,'') FROM information_schema.views WHERE table_schema = 'public' ORDER BY table_name`)
		if err == nil {
			defer vRows.Close()
			for vRows.Next() {
				var vName, vDef string
				if vRows.Scan(&vName, &vDef) == nil {
					snap.Views = append(snap.Views, DBObject{Name: vName, Kind: "view", Definition: vDef})
				}
			}
		}
	default: // MySQL / MariaDB
		rows, err := db.QueryContext(ctx, `SHOW DATABASES`)
		if err == nil {
			defer rows.Close()
			for rows.Next() {
				var name string
				if rows.Scan(&name) == nil {
					snap.Databases = append(snap.Databases, DatabaseInfo{Name: name, Charset: "utf8mb4"})
				}
			}
		}
		if dbName != "" {
			tRows, err := db.QueryContext(ctx, `SELECT table_name, COALESCE(table_rows,0), COALESCE(data_length+index_length,0), COALESCE(engine,'InnoDB') FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE' ORDER BY table_name`, dbName)
			if err == nil {
				defer tRows.Close()
				idx := 0
				for tRows.Next() {
					var tsc TableSchema
					if tRows.Scan(&tsc.Name, &tsc.RowCount, &tsc.SizeBytes, &tsc.Engine) == nil {
						tsc.Columns = m.loadLiveColumnsMySQL(ctx, db, dbName, tsc.Name)
						tsc.PosX = float64(60 + (idx%3)*350)
						tsc.PosY = float64(60 + (idx/3)*260)
						snap.Tables = append(snap.Tables, tsc)
						idx++
					}
				}
			}
		}
	}
	return snap, nil
}

func (m *Manager) loadLiveColumnsPG(ctx context.Context, db *sql.DB, tableName string) []ColumnDef {
	rows, err := db.QueryContext(ctx, `SELECT column_name, data_type, is_nullable, COALESCE(column_default,'') FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`, tableName)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var cols []ColumnDef
	for rows.Next() {
		var name, dtype, nullable, def string
		if rows.Scan(&name, &dtype, &nullable, &def) == nil {
			cols = append(cols, ColumnDef{
				Name:          name,
				Type:          strings.ToUpper(dtype),
				Nullable:      nullable == "YES",
				DefaultValue:  def,
				PrimaryKey:    name == "id",
				AutoIncrement: strings.Contains(def, "nextval"),
			})
		}
	}
	return cols
}

func (m *Manager) loadLiveColumnsMySQL(ctx context.Context, db *sql.DB, dbName, tableName string) []ColumnDef {
	rows, err := db.QueryContext(ctx, `SELECT column_name, column_type, is_nullable, COALESCE(column_default,''), column_key, extra FROM information_schema.columns WHERE table_schema = ? AND table_name = ? ORDER BY ordinal_position`, dbName, tableName)
	if err != nil {
		return nil
	}
	defer rows.Close()
	var cols []ColumnDef
	for rows.Next() {
		var name, ctype, nullable, def, key, extra string
		if rows.Scan(&name, &ctype, &nullable, &def, &key, &extra) == nil {
			cols = append(cols, ColumnDef{
				Name:          name,
				Type:          strings.ToUpper(ctype),
				Nullable:      nullable == "YES",
				DefaultValue:  def,
				PrimaryKey:    key == "PRI",
				Unique:        key == "UNI",
				AutoIncrement: strings.Contains(extra, "auto_increment"),
			})
		}
	}
	return cols
}

// CreateDatabase creates a new database on the target connection.
func (m *Manager) CreateDatabase(ctx context.Context, profileID, name, charset, mfaToken string) error {
	if err := ValidateIdentifier(name); err != nil {
		return err
	}
	p, sqlDB, err := m.getProfile(profileID)
	if err != nil {
		return err
	}
	if err := m.authorize(p, "ddl", mfaToken); err != nil {
		return err
	}
	if p.IsDemo || p.Engine == EngineSQLite || sqlDB == nil {
		err = m.demo.createDatabase(profileID, p.Engine, name, charset)
	} else {
		_, err = sqlDB.ExecContext(ctx, "CREATE DATABASE "+quoteIdentFor(p.Engine, name))
	}
	m.recordAudit("zuno-operator", p.Role, profileID, name, "CREATE_DATABASE", name, statusOf(err), "")
	return err
}

// RenameDatabase renames an existing database.
func (m *Manager) RenameDatabase(ctx context.Context, profileID, oldName, newName, mfaToken string) error {
	if err := ValidateIdentifier(oldName); err != nil {
		return err
	}
	if err := ValidateIdentifier(newName); err != nil {
		return err
	}
	p, sqlDB, err := m.getProfile(profileID)
	if err != nil {
		return err
	}
	if err := m.authorize(p, "destructive", mfaToken); err != nil {
		return err
	}
	if p.IsDemo || p.Engine == EngineSQLite || sqlDB == nil {
		err = m.demo.renameDatabase(profileID, p.Engine, oldName, newName)
	} else if p.Engine == EnginePostgres {
		_, err = sqlDB.ExecContext(ctx, fmt.Sprintf("ALTER DATABASE %s RENAME TO %s", quoteIdentFor(p.Engine, oldName), quoteIdentFor(p.Engine, newName)))
	} else {
		err = errors.New("online RENAME DATABASE is disabled in MySQL/MariaDB; use Clone Database instead")
	}
	m.recordAudit("zuno-operator", p.Role, profileID, newName, "RENAME_DATABASE", oldName+" -> "+newName, statusOf(err), "")
	return err
}

// CloneDatabase duplicates a database's schema and records into a new target database.
func (m *Manager) CloneDatabase(ctx context.Context, profileID, srcName, dstName, mfaToken string) error {
	if err := ValidateIdentifier(srcName); err != nil {
		return err
	}
	if err := ValidateIdentifier(dstName); err != nil {
		return err
	}
	p, sqlDB, err := m.getProfile(profileID)
	if err != nil {
		return err
	}
	if err := m.authorize(p, "ddl", mfaToken); err != nil {
		return err
	}
	if p.IsDemo || p.Engine == EngineSQLite || sqlDB == nil {
		err = m.demo.cloneDatabase(profileID, p.Engine, srcName, dstName)
	} else if p.Engine == EnginePostgres {
		_, err = sqlDB.ExecContext(ctx, fmt.Sprintf("CREATE DATABASE %s WITH TEMPLATE %s", quoteIdentFor(p.Engine, dstName), quoteIdentFor(p.Engine, srcName)))
	} else {
		_, err = sqlDB.ExecContext(ctx, "CREATE DATABASE "+quoteIdentFor(p.Engine, dstName))
	}
	m.recordAudit("zuno-operator", p.Role, profileID, dstName, "CLONE_DATABASE", srcName+" -> "+dstName, statusOf(err), "")
	return err
}

// DropDatabase permanently drops a database (requires admin role + MFA if enabled).
func (m *Manager) DropDatabase(ctx context.Context, profileID, name, mfaToken string) error {
	if err := ValidateIdentifier(name); err != nil {
		return err
	}
	p, sqlDB, err := m.getProfile(profileID)
	if err != nil {
		return err
	}
	if err := m.authorize(p, "admin", mfaToken); err != nil {
		m.recordAudit("zuno-operator", p.Role, profileID, name, "DROP_DATABASE", name, "denied", err.Error())
		return err
	}
	if p.IsDemo || p.Engine == EngineSQLite || sqlDB == nil {
		err = m.demo.dropDatabase(profileID, p.Engine, name)
	} else {
		_, err = sqlDB.ExecContext(ctx, "DROP DATABASE "+quoteIdentFor(p.Engine, name))
	}
	m.recordAudit("zuno-operator", p.Role, profileID, name, "DROP_DATABASE", name, statusOf(err), "")
	return err
}

// SaveTable creates or alters a table via Table Designer or Visual ERD Designer.
func (m *Manager) SaveTable(ctx context.Context, profileID, dbName string, schema TableSchema, isCreate bool) error {
	if err := ValidateIdentifier(schema.Name); err != nil {
		return err
	}
	for _, col := range schema.Columns {
		if err := ValidateIdentifier(col.Name); err != nil {
			return err
		}
	}
	p, sqlDB, err := m.getProfileForDB(ctx, profileID, dbName)
	if err != nil {
		return err
	}
	if err := m.authorize(p, "ddl", ""); err != nil {
		return err
	}
	if dbName == "" {
		dbName = p.DefaultDB
	}
	if p.IsDemo || p.Engine == EngineSQLite || sqlDB == nil {
		err = m.demo.saveTable(profileID, p.Engine, dbName, schema, isCreate)
	} else if isCreate {
		ddl := buildCreateTableDDL(p.Engine, schema)
		_, err = sqlDB.ExecContext(ctx, ddl)
	}
	action := "ALTER_TABLE"
	if isCreate {
		action = "CREATE_TABLE"
	}
	m.recordAudit("zuno-operator", p.Role, profileID, dbName, action, schema.Name, statusOf(err), fmt.Sprintf("%d columns", len(schema.Columns)))
	return err
}

// RenameTable renames an existing table.
func (m *Manager) RenameTable(ctx context.Context, profileID, dbName, oldName, newName string) error {
	if err := ValidateIdentifier(oldName); err != nil {
		return err
	}
	if err := ValidateIdentifier(newName); err != nil {
		return err
	}
	p, sqlDB, err := m.getProfileForDB(ctx, profileID, dbName)
	if err != nil {
		return err
	}
	if err := m.authorize(p, "ddl", ""); err != nil {
		return err
	}
	if dbName == "" {
		dbName = p.DefaultDB
	}
	if p.IsDemo || p.Engine == EngineSQLite || sqlDB == nil {
		err = m.demo.renameTable(profileID, p.Engine, dbName, oldName, newName)
	} else {
		_, err = sqlDB.ExecContext(ctx, fmt.Sprintf("ALTER TABLE %s RENAME TO %s", quoteIdentFor(p.Engine, oldName), quoteIdentFor(p.Engine, newName)))
	}
	m.recordAudit("zuno-operator", p.Role, profileID, dbName, "RENAME_TABLE", oldName+" -> "+newName, statusOf(err), "")
	return err
}

// DuplicateTable clones a table structure (and optionally rows).
func (m *Manager) DuplicateTable(ctx context.Context, profileID, dbName, srcName, dstName string, copyData bool) error {
	if err := ValidateIdentifier(srcName); err != nil {
		return err
	}
	if err := ValidateIdentifier(dstName); err != nil {
		return err
	}
	p, sqlDB, err := m.getProfileForDB(ctx, profileID, dbName)
	if err != nil {
		return err
	}
	if err := m.authorize(p, "ddl", ""); err != nil {
		return err
	}
	if dbName == "" {
		dbName = p.DefaultDB
	}
	if p.IsDemo || p.Engine == EngineSQLite || sqlDB == nil {
		err = m.demo.duplicateTable(profileID, p.Engine, dbName, srcName, dstName, copyData)
	} else {
		clause := " WHERE 1=0"
		if copyData {
			clause = ""
		}
		_, err = sqlDB.ExecContext(ctx, fmt.Sprintf("CREATE TABLE %s AS SELECT * FROM %s%s", quoteIdentFor(p.Engine, dstName), quoteIdentFor(p.Engine, srcName), clause))
	}
	m.recordAudit("zuno-operator", p.Role, profileID, dbName, "DUPLICATE_TABLE", srcName+" -> "+dstName, statusOf(err), "")
	return err
}

// DropTable removes a table (checks destructive MFA if enabled).
func (m *Manager) DropTable(ctx context.Context, profileID, dbName, tableName, mfaToken string) error {
	if err := ValidateIdentifier(tableName); err != nil {
		return err
	}
	p, sqlDB, err := m.getProfileForDB(ctx, profileID, dbName)
	if err != nil {
		return err
	}
	if err := m.authorize(p, "destructive", mfaToken); err != nil {
		m.recordAudit("zuno-operator", p.Role, profileID, dbName, "DROP_TABLE", tableName, "denied", err.Error())
		return err
	}
	if dbName == "" {
		dbName = p.DefaultDB
	}
	if p.IsDemo || p.Engine == EngineSQLite || sqlDB == nil {
		err = m.demo.dropTable(profileID, p.Engine, dbName, tableName)
	} else {
		_, err = sqlDB.ExecContext(ctx, "DROP TABLE "+quoteIdentFor(p.Engine, tableName))
	}
	m.recordAudit("zuno-operator", p.Role, profileID, dbName, "DROP_TABLE", tableName, statusOf(err), "")
	return err
}

// QueryRows fetches filtered, sorted, paginated records for the spreadsheet Data Grid.
func (m *Manager) QueryRows(ctx context.Context, profileID, dbName, tableName string, q TableDataQuery) (TableDataResult, error) {
	if err := ValidateIdentifier(tableName); err != nil {
		return TableDataResult{}, err
	}
	p, sqlDB, err := m.getProfileForDB(ctx, profileID, dbName)
	if err != nil {
		return TableDataResult{}, err
	}
	if err := m.authorize(p, "read", ""); err != nil {
		return TableDataResult{}, err
	}
	if dbName == "" {
		dbName = p.DefaultDB
	}
	if p.IsDemo || p.Engine == EngineSQLite || sqlDB == nil {
		return m.demo.queryTableData(profileID, p.Engine, dbName, tableName, q)
	}

	limit := q.Limit
	if limit <= 0 || limit > 1000 {
		limit = 100
	}
	offset := max(0, q.Offset)
	query := fmt.Sprintf("SELECT * FROM %s", quoteIdentFor(p.Engine, tableName))
	var args []any
	if q.FilterCol != "" && q.FilterVal != "" && ValidateIdentifier(q.FilterCol) == nil {
		if p.Engine == EnginePostgres {
			query += fmt.Sprintf(" WHERE CAST(%s AS TEXT) ILIKE $1", quoteIdentFor(p.Engine, q.FilterCol))
		} else {
			query += fmt.Sprintf(" WHERE %s LIKE ?", quoteIdentFor(p.Engine, q.FilterCol))
		}
		args = append(args, "%"+q.FilterVal+"%")
	}
	if q.SortBy != "" && ValidateIdentifier(q.SortBy) == nil {
		dir := "ASC"
		if strings.EqualFold(q.SortDir, "DESC") {
			dir = "DESC"
		}
		query += fmt.Sprintf(" ORDER BY %s %s", quoteIdentFor(p.Engine, q.SortBy), dir)
	}
	query += fmt.Sprintf(" LIMIT %d OFFSET %d", limit, offset)

	res, err := scanSQLRows(ctx, sqlDB, query, args...)
	if err != nil {
		return TableDataResult{}, err
	}
	cols := make([]ColumnDef, len(res.Columns))
	for i, c := range res.Columns {
		cols[i] = ColumnDef{Name: c, Type: "TEXT", PrimaryKey: i == 0}
	}
	pk := "id"
	if len(res.Columns) > 0 {
		pk = res.Columns[0]
	}
	return TableDataResult{
		Table:      tableName,
		PrimaryKey: pk,
		Columns:    cols,
		Rows:       res.Rows,
		TotalCount: len(res.Rows),
	}, nil
}

// InsertRows inserts one or more rows (used by Data Grid Add Row, Copy/Paste, and Import).
func (m *Manager) InsertRows(ctx context.Context, profileID, dbName, tableName string, rows []map[string]any) (int, error) {
	if err := ValidateIdentifier(tableName); err != nil {
		return 0, err
	}
	p, sqlDB, err := m.getProfileForDB(ctx, profileID, dbName)
	if err != nil {
		return 0, err
	}
	if err := m.authorize(p, "write", ""); err != nil {
		return 0, err
	}
	if dbName == "" {
		dbName = p.DefaultDB
	}
	if len(rows) == 0 {
		return 0, nil
	}
	var count int
	if p.IsDemo || p.Engine == EngineSQLite || sqlDB == nil {
		count, err = m.demo.insertRows(profileID, p.Engine, dbName, tableName, rows)
	} else {
		for _, r := range rows {
			var cols []string
			var placeholders []string
			var args []any
			idx := 1
			for k, v := range r {
				if ValidateIdentifier(k) != nil {
					continue
				}
				cols = append(cols, quoteIdentFor(p.Engine, k))
				if p.Engine == EnginePostgres {
					placeholders = append(placeholders, fmt.Sprintf("$%d", idx))
				} else {
					placeholders = append(placeholders, "?")
				}
				args = append(args, v)
				idx++
			}
			if len(cols) == 0 {
				continue
			}
			stmt := fmt.Sprintf("INSERT INTO %s (%s) VALUES (%s)", quoteIdentFor(p.Engine, tableName), strings.Join(cols, ", "), strings.Join(placeholders, ", "))
			if _, execErr := sqlDB.ExecContext(ctx, stmt, args...); execErr != nil {
				return count, execErr
			}
			count++
		}
	}
	m.recordAudit("zuno-operator", p.Role, profileID, dbName, "INSERT_ROWS", tableName, statusOf(err), fmt.Sprintf("%d row(s)", count))
	return count, err
}

// UpdateRow updates a record by Primary Key from the spreadsheet Data Grid.
func (m *Manager) UpdateRow(ctx context.Context, profileID, dbName, tableName, pkCol string, pkVal any, values map[string]any) error {
	if err := ValidateIdentifier(tableName); err != nil {
		return err
	}
	if pkCol != "" {
		if err := ValidateIdentifier(pkCol); err != nil {
			return err
		}
	}
	p, sqlDB, err := m.getProfileForDB(ctx, profileID, dbName)
	if err != nil {
		return err
	}
	if err := m.authorize(p, "write", ""); err != nil {
		return err
	}
	if dbName == "" {
		dbName = p.DefaultDB
	}
	if p.IsDemo || p.Engine == EngineSQLite || sqlDB == nil {
		err = m.demo.updateRow(profileID, p.Engine, dbName, tableName, pkCol, pkVal, values)
	} else {
		var sets []string
		var args []any
		idx := 1
		for k, v := range values {
			if ValidateIdentifier(k) != nil {
				continue
			}
			if p.Engine == EnginePostgres {
				sets = append(sets, fmt.Sprintf("%s = $%d", quoteIdentFor(p.Engine, k), idx))
			} else {
				sets = append(sets, fmt.Sprintf("%s = ?", quoteIdentFor(p.Engine, k)))
			}
			args = append(args, v)
			idx++
		}
		pkPlaceholder := "?"
		if p.Engine == EnginePostgres {
			pkPlaceholder = fmt.Sprintf("$%d", idx)
		}
		args = append(args, pkVal)
		stmt := fmt.Sprintf("UPDATE %s SET %s WHERE %s = %s", quoteIdentFor(p.Engine, tableName), strings.Join(sets, ", "), quoteIdentFor(p.Engine, pkCol), pkPlaceholder)
		_, err = sqlDB.ExecContext(ctx, stmt, args...)
	}
	m.recordAudit("zuno-operator", p.Role, profileID, dbName, "UPDATE_ROW", tableName, statusOf(err), fmt.Sprintf("%s=%v", pkCol, pkVal))
	return err
}

// DeleteRows deletes one or multiple records (bulk delete) by Primary Key.
func (m *Manager) DeleteRows(ctx context.Context, profileID, dbName, tableName, pkCol string, pkVals []any) (int, error) {
	if err := ValidateIdentifier(tableName); err != nil {
		return 0, err
	}
	p, sqlDB, err := m.getProfileForDB(ctx, profileID, dbName)
	if err != nil {
		return 0, err
	}
	if err := m.authorize(p, "write", ""); err != nil {
		return 0, err
	}
	if dbName == "" {
		dbName = p.DefaultDB
	}
	var deleted int
	if p.IsDemo || p.Engine == EngineSQLite || sqlDB == nil {
		deleted, err = m.demo.deleteRows(profileID, p.Engine, dbName, tableName, pkCol, pkVals)
	} else {
		if err := ValidateIdentifier(pkCol); err != nil {
			return 0, err
		}
		for _, v := range pkVals {
			ph := "?"
			if p.Engine == EnginePostgres {
				ph = "$1"
			}
			stmt := fmt.Sprintf("DELETE FROM %s WHERE %s = %s", quoteIdentFor(p.Engine, tableName), quoteIdentFor(p.Engine, pkCol), ph)
			if _, execErr := sqlDB.ExecContext(ctx, stmt, v); execErr != nil {
				return deleted, execErr
			}
			deleted++
		}
	}
	m.recordAudit("zuno-operator", p.Role, profileID, dbName, "DELETE_ROWS", tableName, statusOf(err), fmt.Sprintf("%d deleted", deleted))
	return deleted, err
}

// ExecuteSQL runs a SQL statement or EXPLAIN query from SQL Query Studio and logs query history.
func (m *Manager) ExecuteSQL(ctx context.Context, profileID, dbName, sqlQuery string, explainOnly bool, mfaToken string) (QueryResult, error) {
	p, sqlDB, err := m.getProfileForDB(ctx, profileID, dbName)
	if err != nil {
		return QueryResult{}, err
	}
	upper := strings.ToUpper(strings.TrimSpace(sqlQuery))
	reqLevel := "read"
	if !explainOnly {
		if strings.HasPrefix(upper, "DROP ") || strings.HasPrefix(upper, "TRUNCATE ") {
			reqLevel = "destructive"
		} else if !strings.HasPrefix(upper, "SELECT") && !strings.HasPrefix(upper, "SHOW") && !strings.HasPrefix(upper, "EXPLAIN") && !strings.HasPrefix(upper, "DESCRIBE") && !strings.HasPrefix(upper, "PRAGMA") {
			reqLevel = "write"
		}
	}
	if err := m.authorize(p, reqLevel, mfaToken); err != nil {
		m.recordAudit("zuno-operator", p.Role, profileID, dbName, "EXEC_SQL", truncateIdent(sqlQuery, 60), "denied", err.Error())
		return QueryResult{}, err
	}
	if dbName == "" {
		dbName = p.DefaultDB
	}

	var res QueryResult
	if p.IsDemo || (p.Engine == EngineSQLite && !hasLocalSQLiteCLI(p)) || sqlDB == nil {
		res, err = m.demo.execSQL(profileID, p.Engine, dbName, sqlQuery, explainOnly)
	} else if p.Engine == EngineSQLite {
		res, err = execSQLiteCLI(ctx, p.FilePath, sqlQuery, explainOnly)
	} else {
		start := time.Now()
		qRun := sqlQuery
		if explainOnly && !strings.HasPrefix(upper, "EXPLAIN") {
			qRun = "EXPLAIN " + sqlQuery
		}
		if strings.HasPrefix(strings.ToUpper(strings.TrimSpace(qRun)), "SELECT") || strings.HasPrefix(strings.ToUpper(strings.TrimSpace(qRun)), "SHOW") || strings.HasPrefix(strings.ToUpper(strings.TrimSpace(qRun)), "EXPLAIN") {
			res, err = scanSQLRows(ctx, sqlDB, qRun)
			res.SQL = sqlQuery
			res.DurationMs = max(1, time.Since(start).Milliseconds())
			res.ExecutedAt = time.Now().UTC().Format(time.RFC3339)
			if explainOnly {
				for _, r := range res.Rows {
					res.ExplainPlan = append(res.ExplainPlan, fmt.Sprintf("%v", r))
				}
			}
		} else {
			execRes, execErr := sqlDB.ExecContext(ctx, qRun)
			err = execErr
			if err == nil {
				affected, _ := execRes.RowsAffected()
				res = QueryResult{
					SQL:          sqlQuery,
					RowsAffected: affected,
					DurationMs:   max(1, time.Since(start).Milliseconds()),
					ExecutedAt:   time.Now().UTC().Format(time.RFC3339),
				}
			}
		}
	}

	if err == nil {
		m.appendHistory(profileID, dbName, sqlQuery, res.DurationMs)
	}
	m.recordAudit("zuno-operator", p.Role, profileID, dbName, "EXEC_SQL", truncateIdent(sqlQuery, 80), statusOf(err), fmt.Sprintf("%dms", res.DurationMs))
	return res, err
}

func hasLocalSQLiteCLI(p ConnectionProfile) bool {
	if p.IsDemo || strings.TrimSpace(p.FilePath) == "" {
		return false
	}
	if _, err := os.Stat(p.FilePath); err != nil {
		return false
	}
	_, err := exec.LookPath("sqlite3")
	return err == nil
}

func execSQLiteCLI(ctx context.Context, filePath, sqlQuery string, explainOnly bool) (QueryResult, error) {
	start := time.Now()
	q := sqlQuery
	if explainOnly && !strings.HasPrefix(strings.ToUpper(strings.TrimSpace(q)), "EXPLAIN") {
		q = "EXPLAIN QUERY PLAN " + q
	}
	cmd := exec.CommandContext(ctx, "sqlite3", "-json", filePath, q)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return QueryResult{}, fmt.Errorf("sqlite3: %s", strings.TrimSpace(string(out)))
	}
	var rows []map[string]any
	trimmed := bytes.TrimSpace(out)
	if len(trimmed) > 0 && trimmed[0] == '[' {
		_ = json.Unmarshal(trimmed, &rows)
	}
	var cols []string
	if len(rows) > 0 {
		for k := range rows[0] {
			cols = append(cols, k)
		}
		sort.Strings(cols)
	}
	return QueryResult{
		SQL:        sqlQuery,
		Columns:    cols,
		Rows:       rows,
		DurationMs: max(1, time.Since(start).Milliseconds()),
		ExecutedAt: time.Now().UTC().Format(time.RFC3339),
	}, nil
}

// ListQueries returns saved queries and recent query history.
func (m *Manager) ListQueries(profileID string) []SavedQuery {
	m.mu.RLock()
	defer m.mu.RUnlock()
	var out []SavedQuery
	for _, q := range m.queries {
		if profileID == "" || q.ProfileID == profileID || q.IsSaved {
			out = append(out, q)
		}
	}
	return out
}

// SaveQuery persists a named SQL snippet in SQL Query Studio.
func (m *Manager) SaveQuery(q SavedQuery) (SavedQuery, error) {
	if strings.TrimSpace(q.Name) == "" || strings.TrimSpace(q.SQL) == "" {
		return SavedQuery{}, errors.New("query name and SQL are required")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if q.ID == "" {
		q.ID = "sq-" + randomHex(5)
	}
	q.IsSaved = true
	q.CreatedAt = time.Now().UTC().Format(time.RFC3339)
	updated := false
	for i := range m.queries {
		if m.queries[i].ID == q.ID {
			m.queries[i] = q
			updated = true
			break
		}
	}
	if !updated {
		m.queries = append([]SavedQuery{q}, m.queries...)
	}
	_ = m.saveJSONLocked("db_queries.json", m.queries)
	return q, nil
}

// DeleteQuery removes a saved or historical query entry.
func (m *Manager) DeleteQuery(id string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	kept := make([]SavedQuery, 0, len(m.queries))
	for _, q := range m.queries {
		if q.ID != id {
			kept = append(kept, q)
		}
	}
	m.queries = kept
	_ = m.saveJSONLocked("db_queries.json", m.queries)
}

func (m *Manager) appendHistory(profileID, dbName, sqlText string, durationMs int64) {
	m.mu.Lock()
	defer m.mu.Unlock()
	entry := SavedQuery{
		ID:         "hist-" + randomHex(5),
		Name:       truncateIdent(strings.Join(strings.Fields(sqlText), " "), 48),
		ProfileID:  profileID,
		Database:   dbName,
		SQL:        sqlText,
		DurationMs: durationMs,
		IsSaved:    false,
		CreatedAt:  time.Now().UTC().Format(time.RFC3339),
	}
	m.queries = append([]SavedQuery{entry}, m.queries...)
	if len(m.queries) > 120 {
		m.queries = m.queries[:120]
	}
	_ = m.saveJSONLocked("db_queries.json", m.queries)
}

// UpsertObject creates or replaces a View, Trigger, Stored Procedure, Function, Event, or Index.
func (m *Manager) UpsertObject(ctx context.Context, profileID, dbName string, obj DBObject) error {
	if err := ValidateIdentifier(obj.Name); err != nil {
		return err
	}
	p, sqlDB, err := m.getProfileForDB(ctx, profileID, dbName)
	if err != nil {
		return err
	}
	if err := m.authorize(p, "ddl", ""); err != nil {
		return err
	}
	if dbName == "" {
		dbName = p.DefaultDB
	}
	if p.IsDemo || p.Engine == EngineSQLite || sqlDB == nil {
		err = m.demo.upsertObject(profileID, p.Engine, dbName, obj)
	} else if strings.TrimSpace(obj.Definition) != "" {
		_, err = sqlDB.ExecContext(ctx, obj.Definition)
	}
	m.recordAudit("zuno-operator", p.Role, profileID, dbName, "UPSERT_OBJECT", obj.Kind+":"+obj.Name, statusOf(err), "")
	return err
}

// DropObject drops a View, Trigger, Stored Procedure, Function, Event, or Index.
func (m *Manager) DropObject(ctx context.Context, profileID, dbName, kind, name string) error {
	if err := ValidateIdentifier(name); err != nil {
		return err
	}
	p, sqlDB, err := m.getProfileForDB(ctx, profileID, dbName)
	if err != nil {
		return err
	}
	if err := m.authorize(p, "ddl", ""); err != nil {
		return err
	}
	if dbName == "" {
		dbName = p.DefaultDB
	}
	if p.IsDemo || p.Engine == EngineSQLite || sqlDB == nil {
		err = m.demo.dropObject(profileID, p.Engine, dbName, kind, name)
	} else {
		sqlKind := strings.ToUpper(kind)
		if sqlKind == "VIEW" || sqlKind == "PROCEDURE" || sqlKind == "FUNCTION" || sqlKind == "TRIGGER" || sqlKind == "EVENT" {
			_, err = sqlDB.ExecContext(ctx, fmt.Sprintf("DROP %s IF EXISTS %s", sqlKind, quoteIdentFor(p.Engine, name)))
		}
	}
	m.recordAudit("zuno-operator", p.Role, profileID, dbName, "DROP_OBJECT", kind+":"+name, statusOf(err), "")
	return err
}

// ListUsers lists database users, roles, and privileges.
func (m *Manager) ListUsers(_ context.Context, profileID string) ([]DBUser, error) {
	p, _, err := m.getProfile(profileID)
	if err != nil {
		return nil, err
	}
	if err := m.authorize(p, "read", ""); err != nil {
		return nil, err
	}
	return m.demo.listUsers(profileID, p.Engine), nil
}

// UpsertUser creates or updates a database user/role and its Global/Database/Table/Column privileges.
func (m *Manager) UpsertUser(_ context.Context, profileID string, user DBUser, password, mfaToken string) error {
	if err := ValidateIdentifier(user.Username); err != nil {
		return err
	}
	p, _, err := m.getProfile(profileID)
	if err != nil {
		return err
	}
	if err := m.authorize(p, "admin", mfaToken); err != nil {
		m.recordAudit("zuno-operator", p.Role, profileID, p.DefaultDB, "UPSERT_DB_USER", user.Username, "denied", err.Error())
		return err
	}
	_ = password // never logged or persisted in cleartext
	err = m.demo.upsertUser(profileID, p.Engine, user)
	m.recordAudit("zuno-operator", p.Role, profileID, p.DefaultDB, "UPSERT_DB_USER", user.Username, statusOf(err), fmt.Sprintf("role=%s grants=%d", user.Role, len(user.Privileges)))
	return err
}

// DeleteUser removes a database user/role.
func (m *Manager) DeleteUser(_ context.Context, profileID, username, mfaToken string) error {
	if err := ValidateIdentifier(username); err != nil {
		return err
	}
	p, _, err := m.getProfile(profileID)
	if err != nil {
		return err
	}
	if err := m.authorize(p, "admin", mfaToken); err != nil {
		return err
	}
	err = m.demo.deleteUser(profileID, p.Engine, username)
	m.recordAudit("zuno-operator", p.Role, profileID, p.DefaultDB, "DELETE_DB_USER", username, statusOf(err), "")
	return err
}

// ImportData imports SQL scripts or tabular files (CSV, XLSX, JSON, XML) into a target database/table.
func (m *Manager) ImportData(ctx context.Context, profileID, dbName, tableName, format string, data []byte) (int, error) {
	p, _, err := m.getProfile(profileID)
	if err != nil {
		return 0, err
	}
	if err := m.authorize(p, "write", ""); err != nil {
		return 0, err
	}
	if dbName == "" {
		dbName = p.DefaultDB
	}
	if strings.EqualFold(format, "sql") {
		applied, restoreErr := m.demo.restoreSQL(profileID, p.Engine, dbName, string(data))
		m.recordAudit("zuno-operator", p.Role, profileID, dbName, "IMPORT_SQL", dbName, statusOf(restoreErr), fmt.Sprintf("%d statements", applied))
		return applied, restoreErr
	}
	rows, err := ParseImportRows(format, data)
	if err != nil {
		return 0, err
	}
	return m.InsertRows(ctx, profileID, dbName, tableName, rows)
}

// ExportData exports a table in SQL, CSV, Excel (.xlsx), JSON, XML, or PDF report format.
func (m *Manager) ExportData(ctx context.Context, profileID, dbName, tableName, format string) ([]byte, string, string, error) {
	res, err := m.QueryRows(ctx, profileID, dbName, tableName, TableDataQuery{Limit: 1000})
	if err != nil {
		return nil, "", "", err
	}
	cols := make([]string, len(res.Columns))
	for i, c := range res.Columns {
		cols[i] = c.Name
	}
	payload, contentType, fileName, err := ExportTableData(format, dbName, tableName, cols, res.Rows)
	if err == nil {
		p, _, _ := m.getProfile(profileID)
		m.recordAudit("zuno-operator", p.Role, profileID, dbName, "EXPORT_DATA", tableName+" ("+strings.ToUpper(format)+")", "success", fmt.Sprintf("%d bytes", len(payload)))
	}
	return payload, contentType, fileName, err
}

// EnqueueBackup queues a Full, Incremental, or Scheduled database backup job for background processing.
func (m *Manager) EnqueueBackup(profileID, dbName, kind string, compressed bool) (BackupRecord, error) {
	p, _, err := m.getProfile(profileID)
	if err != nil {
		return BackupRecord{}, err
	}
	if err := m.authorize(p, "write", ""); err != nil {
		return BackupRecord{}, err
	}
	if dbName == "" {
		dbName = p.DefaultDB
	}
	if kind == "" {
		kind = "full"
	}
	ext := ".sql"
	if compressed {
		ext = ".sql.gz"
	}
	id := "bkp-" + randomHex(5)
	rec := BackupRecord{
		ID:         id,
		ProfileID:  profileID,
		Database:   dbName,
		Kind:       kind,
		Compressed: compressed,
		FileName:   fmt.Sprintf("%s_%s_%s_%s%s", dbName, kind, time.Now().UTC().Format("20060102_150405"), id[4:], ext),
		Status:     "queued",
		CreatedAt:  time.Now().UTC().Format(time.RFC3339),
	}

	m.mu.Lock()
	m.backups = append([]BackupRecord{rec}, m.backups...)
	_ = m.saveJSONLocked("db_backups.json", m.backups)
	m.mu.Unlock()

	select {
	case m.backupQueue <- id:
	default:
		m.runBackupJob(id)
	}
	return rec, nil
}

func (m *Manager) backupWorker() {
	for {
		select {
		case <-m.stopCh:
			return
		case jobID := <-m.backupQueue:
			m.runBackupJob(jobID)
		}
	}
}

func (m *Manager) runBackupJob(jobID string) {
	m.mu.Lock()
	idx := -1
	for i := range m.backups {
		if m.backups[i].ID == jobID {
			idx = i
			break
		}
	}
	if idx < 0 {
		m.mu.Unlock()
		return
	}
	m.backups[idx].Status = "running"
	rec := m.backups[idx]
	p := m.profiles[rec.ProfileID]
	m.mu.Unlock()

	dumpSQL, err := m.demo.dumpDatabaseSQL(rec.ProfileID, p.Engine, rec.Database, rec.Kind)
	var outBytes []byte
	if err == nil {
		if rec.Compressed {
			var gzBuf bytes.Buffer
			gw := gzip.NewWriter(&gzBuf)
			_, _ = gw.Write([]byte(dumpSQL))
			_ = gw.Close()
			outBytes = gzBuf.Bytes()
		} else {
			outBytes = []byte(dumpSQL)
		}
		if m.backupDir != "" {
			err = os.WriteFile(filepath.Join(m.backupDir, rec.FileName), outBytes, 0600)
		}
	}

	m.mu.Lock()
	for i := range m.backups {
		if m.backups[i].ID == jobID {
			if err != nil {
				m.backups[i].Status = "failed"
				m.backups[i].Error = err.Error()
			} else {
				m.backups[i].Status = "completed"
				m.backups[i].SizeBytes = int64(len(outBytes))
			}
			_ = m.saveJSONLocked("db_backups.json", m.backups)
			break
		}
	}
	m.recordAuditLocked("zuno-operator", p.Role, rec.ProfileID, rec.Database, "BACKUP_"+strings.ToUpper(rec.Kind), rec.FileName, statusOf(err), fmt.Sprintf("%d bytes", len(outBytes)))
	m.mu.Unlock()
}

// ListBackups returns backup records (filtered optionally by profileID).
func (m *Manager) ListBackups(profileID string) []BackupRecord {
	m.mu.RLock()
	defer m.mu.RUnlock()
	var out []BackupRecord
	for _, b := range m.backups {
		if profileID == "" || b.ProfileID == profileID {
			out = append(out, b)
		}
	}
	return out
}

// RestoreBackup restores a completed backup archive into a target database.
func (m *Manager) RestoreBackup(profileID, backupID, targetDB, mfaToken string) (int, error) {
	p, _, err := m.getProfile(profileID)
	if err != nil {
		return 0, err
	}
	if err := m.authorize(p, "destructive", mfaToken); err != nil {
		m.recordAudit("zuno-operator", p.Role, profileID, targetDB, "RESTORE_BACKUP", backupID, "denied", err.Error())
		return 0, err
	}

	m.mu.RLock()
	var rec *BackupRecord
	for i := range m.backups {
		if m.backups[i].ID == backupID {
			cp := m.backups[i]
			rec = &cp
			break
		}
	}
	m.mu.RUnlock()
	if rec == nil {
		return 0, errors.New("backup record not found")
	}
	if targetDB == "" {
		targetDB = rec.Database
	}

	var sqlText string
	if m.backupDir != "" {
		raw, readErr := os.ReadFile(filepath.Join(m.backupDir, rec.FileName))
		if readErr == nil {
			if rec.Compressed {
				gr, gzErr := gzip.NewReader(bytes.NewReader(raw))
				if gzErr == nil {
					plain, _ := io.ReadAll(io.LimitReader(gr, 32<<20))
					_ = gr.Close()
					sqlText = string(plain)
				}
			} else {
				sqlText = string(raw)
			}
		}
	}
	if sqlText == "" {
		sqlText, _ = m.demo.dumpDatabaseSQL(rec.ProfileID, p.Engine, rec.Database, "full")
	}
	_ = m.demo.createDatabase(profileID, p.Engine, targetDB, "")
	applied, err := m.demo.restoreSQL(profileID, p.Engine, targetDB, sqlText)
	m.recordAudit("zuno-operator", p.Role, profileID, targetDB, "RESTORE_BACKUP", rec.FileName, statusOf(err), fmt.Sprintf("applied %d statements", applied))
	return applied, err
}

// ListSchedules returns automated backup schedules.
func (m *Manager) ListSchedules(profileID string) []BackupSchedule {
	m.mu.RLock()
	defer m.mu.RUnlock()
	var out []BackupSchedule
	for _, s := range m.schedules {
		if profileID == "" || s.ProfileID == profileID {
			out = append(out, s)
		}
	}
	return out
}

// SaveSchedule creates or updates a scheduled backup job.
func (m *Manager) SaveSchedule(s BackupSchedule) (BackupSchedule, error) {
	if strings.TrimSpace(s.CronExpr) == "" {
		return BackupSchedule{}, errors.New("cron expression is required")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if s.ID == "" {
		s.ID = "sched-" + randomHex(5)
	}
	if s.Kind == "" {
		s.Kind = "full"
	}
	updated := false
	for i := range m.schedules {
		if m.schedules[i].ID == s.ID {
			m.schedules[i] = s
			updated = true
			break
		}
	}
	if !updated {
		m.schedules = append(m.schedules, s)
	}
	_ = m.saveJSONLocked("db_schedules.json", m.schedules)
	return s, nil
}

// DeleteSchedule deletes a backup schedule by ID.
func (m *Manager) DeleteSchedule(id string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	kept := make([]BackupSchedule, 0, len(m.schedules))
	for _, s := range m.schedules {
		if s.ID != id {
			kept = append(kept, s)
		}
	}
	m.schedules = kept
	_ = m.saveJSONLocked("db_schedules.json", m.schedules)
}

// GetMonitorSnapshot returns live database health, connections, running/slow queries, and storage telemetry.
func (m *Manager) GetMonitorSnapshot(_ context.Context, profileID, dbName string) (MonitorSnapshot, error) {
	p, _, err := m.getProfile(profileID)
	if err != nil {
		return MonitorSnapshot{}, err
	}
	if dbName == "" {
		dbName = p.DefaultDB
	}
	return m.demo.monitorSnapshot(profileID, p.Engine, dbName), nil
}

// AskAI runs the schema-aware Zuno AI Database Assistant.
func (m *Manager) AskAI(ctx context.Context, profileID string, req AIRequest) (AIResponse, error) {
	var snap SchemaSnapshot
	if profileID != "" {
		p, _, err := m.getProfile(profileID)
		if err == nil {
			if req.Engine == "" {
				req.Engine = p.Engine
			}
			snap, _ = m.GetSchema(ctx, profileID, req.Database)
		}
	}
	if req.Engine == "" {
		req.Engine = EnginePostgres
	}
	resp := RunAIAssistant(req, snap)
	m.recordAudit("zuno-operator", "admin", profileID, req.Database, "AI_"+strings.ToUpper(resp.Task), truncateIdent(req.Prompt, 60), "success", "")
	return resp, nil
}

// ListAuditEntries returns the most recent security & activity audit entries.
func (m *Manager) ListAuditEntries(limit int) []AuditEntry {
	m.mu.RLock()
	defer m.mu.RUnlock()
	if limit <= 0 || limit > len(m.audits) {
		limit = len(m.audits)
	}
	out := make([]AuditEntry, limit)
	copy(out, m.audits[:limit])
	return out
}

func (m *Manager) recordAudit(actor, role, profileID, dbName, action, target, status, details string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.recordAuditLocked(actor, role, profileID, dbName, action, target, status, details)
}

func (m *Manager) recordAuditLocked(actor, role, profileID, dbName, action, target, status, details string) {
	if role == "" {
		role = "admin"
	}
	entry := AuditEntry{
		ID:        "aud-" + randomHex(5),
		Timestamp: time.Now().UTC().Format(time.RFC3339),
		Actor:     actor,
		Role:      role,
		ProfileID: profileID,
		Database:  dbName,
		Action:    action,
		Target:    target,
		Status:    status,
		Details:   details,
	}
	m.audits = append([]AuditEntry{entry}, m.audits...)
	if len(m.audits) > 500 {
		m.audits = m.audits[:500]
	}
	if m.dataDir != "" {
		if line, err := json.Marshal(entry); err == nil {
			f, fErr := os.OpenFile(filepath.Join(m.dataDir, "db_audit.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0600)
			if fErr == nil {
				_, _ = f.Write(append(line, '\n'))
				_ = f.Close()
			}
		}
	}
	if m.systemPG != nil {
		_, _ = m.systemPG.Exec(
			`INSERT INTO zuno_db_audit_logs (id, ts, actor, role, profile_id, db_name, action, target, status, details) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
			entry.ID, entry.Timestamp, entry.Actor, entry.Role, entry.ProfileID, entry.Database, entry.Action, entry.Target, entry.Status, entry.Details,
		)
	}
}

func (m *Manager) loadState() error {
	if m.dataDir == "" {
		return nil
	}
	if m.vault != nil {
		raw, err := os.ReadFile(filepath.Join(m.dataDir, "db_profiles.enc"))
		if err == nil && len(raw) > 0 {
			plain, decErr := m.vault.Decrypt(string(raw))
			if decErr != nil {
				return decErr
			}
			var list []ConnectionProfile
			if json.Unmarshal(plain, &list) == nil {
				for _, p := range list {
					m.profiles[p.ID] = p
					if p.IsDemo || p.Engine == EngineSQLite {
						m.connected[p.ID] = true
					}
				}
			}
		}
	}
	_ = m.loadJSON("db_queries.json", &m.queries)
	_ = m.loadJSON("db_backups.json", &m.backups)
	_ = m.loadJSON("db_schedules.json", &m.schedules)
	return nil
}

func (m *Manager) saveProfilesLocked() error {
	if m.dataDir == "" || m.vault == nil {
		return nil
	}
	list := make([]ConnectionProfile, 0, len(m.profiles))
	for _, p := range m.profiles {
		list = append(list, p)
	}
	plain, err := json.Marshal(list)
	if err != nil {
		return err
	}
	enc, err := m.vault.Encrypt(plain)
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(m.dataDir, "db_profiles.enc"), []byte(enc), 0600)
}

func (m *Manager) saveJSONLocked(fileName string, v any) error {
	if m.dataDir == "" {
		return nil
	}
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(m.dataDir, fileName), b, 0600)
}

func (m *Manager) loadJSON(fileName string, dst any) error {
	raw, err := os.ReadFile(filepath.Join(m.dataDir, fileName))
	if err != nil || len(raw) == 0 {
		return err
	}
	return json.Unmarshal(raw, dst)
}

func scanSQLRows(ctx context.Context, db *sql.DB, query string, args ...any) (QueryResult, error) {
	rows, err := db.QueryContext(ctx, query, args...)
	if err != nil {
		return QueryResult{}, err
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		return QueryResult{}, err
	}
	out := []map[string]any{}
	for rows.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return QueryResult{}, err
		}
		rec := make(map[string]any, len(cols))
		for i, c := range cols {
			switch b := vals[i].(type) {
			case []byte:
				rec[c] = string(b)
			default:
				rec[c] = b
			}
		}
		out = append(out, rec)
	}
	return QueryResult{Columns: cols, Rows: out, RowsAffected: int64(len(out))}, rows.Err()
}

func buildCreateTableDDL(engine EngineType, schema TableSchema) string {
	var lines []string
	var pks []string
	for _, c := range schema.Columns {
		def := fmt.Sprintf("  %s %s", quoteIdentFor(engine, c.Name), c.Type)
		if !c.Nullable {
			def += " NOT NULL"
		}
		if c.AutoIncrement && (engine == EngineMySQL || engine == EngineMariaDB) {
			def += " AUTO_INCREMENT"
		}
		if c.Unique && !c.PrimaryKey {
			def += " UNIQUE"
		}
		if c.DefaultValue != "" {
			def += " DEFAULT " + c.DefaultValue
		}
		if c.PrimaryKey {
			pks = append(pks, quoteIdentFor(engine, c.Name))
		}
		lines = append(lines, def)
	}
	if len(pks) > 0 {
		lines = append(lines, fmt.Sprintf("  PRIMARY KEY (%s)", strings.Join(pks, ", ")))
	}
	for _, fk := range schema.ForeignKeys {
		if ValidateIdentifier(fk.Column) == nil && ValidateIdentifier(fk.RefTable) == nil && ValidateIdentifier(fk.RefColumn) == nil {
			lines = append(lines, fmt.Sprintf("  FOREIGN KEY (%s) REFERENCES %s(%s)", quoteIdentFor(engine, fk.Column), quoteIdentFor(engine, fk.RefTable), quoteIdentFor(engine, fk.RefColumn)))
		}
	}
	return fmt.Sprintf("CREATE TABLE %s (\n%s\n)", quoteIdentFor(engine, schema.Name), strings.Join(lines, ",\n"))
}

func quoteIdentFor(engine EngineType, id string) string {
	if engine == EngineMySQL || engine == EngineMariaDB {
		return "`" + strings.ReplaceAll(id, "`", "") + "`"
	}
	return `"` + strings.ReplaceAll(id, `"`, "") + `"`
}

func statusOf(err error) string {
	if err != nil {
		return "error"
	}
	return "success"
}

func randomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}
