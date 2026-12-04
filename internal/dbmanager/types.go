package dbmanager

import "time"

// EngineType identifies the relational database engine.
type EngineType string

const (
	EngineMySQL    EngineType = "mysql"
	EngineMariaDB  EngineType = "mariadb"
	EnginePostgres EngineType = "postgres"
	EngineSQLite   EngineType = "sqlite"
)

// ConnectionProfile stores encrypted database credentials and connection metadata.
type ConnectionProfile struct {
	ID                string     `json:"id"`
	Name              string     `json:"name"`
	Engine            EngineType `json:"engine"`
	Environment       string     `json:"environment"` // "production" | "staging" | "development"
	Host              string     `json:"host"`
	Port              int        `json:"port"`
	Username          string     `json:"username"`
	Password          string     `json:"password,omitempty"`
	DefaultDB         string     `json:"defaultDb"`
	FilePath          string     `json:"filePath,omitempty"` // SQLite path
	SSLEnabled        bool       `json:"sslEnabled"`
	SSLMode           string     `json:"sslMode,omitempty"` // disable | require | verify-full
	SSHTunnelServerID string     `json:"sshTunnelServerId,omitempty"`
	Role              string     `json:"role"` // "admin" | "editor" | "viewer"
	MFARequired       bool       `json:"mfaRequired"`
	MFACode           string     `json:"mfaCode,omitempty"` // TOTP/PIN secret encrypted at rest
	IsDemo            bool       `json:"isDemo"`
	CreatedAt         time.Time  `json:"createdAt"`
	UpdatedAt         time.Time  `json:"updatedAt"`
}

// PublicConnectionProfile redacts secrets before returning over REST APIs.
type PublicConnectionProfile struct {
	ID                string     `json:"id"`
	Name              string     `json:"name"`
	Engine            EngineType `json:"engine"`
	Environment       string     `json:"environment"`
	Host              string     `json:"host"`
	Port              int        `json:"port"`
	Username          string     `json:"username"`
	HasPassword       bool       `json:"hasPassword"`
	DefaultDB         string     `json:"defaultDb"`
	FilePath          string     `json:"filePath,omitempty"`
	SSLEnabled        bool       `json:"sslEnabled"`
	SSLMode           string     `json:"sslMode,omitempty"`
	SSHTunnelServerID string     `json:"sshTunnelServerId,omitempty"`
	Role              string     `json:"role"`
	MFARequired       bool       `json:"mfaRequired"`
	IsDemo            bool       `json:"isDemo"`
	Connected         bool       `json:"connected"`
	CreatedAt         time.Time  `json:"createdAt"`
	UpdatedAt         time.Time  `json:"updatedAt"`
}

// Redact strips Password and MFACode from a ConnectionProfile.
func (p ConnectionProfile) Redact(connected bool) PublicConnectionProfile {
	role := p.Role
	if role == "" {
		role = "admin"
	}
	env := p.Environment
	if env == "" {
		env = "development"
	}
	return PublicConnectionProfile{
		ID:                p.ID,
		Name:              p.Name,
		Engine:            p.Engine,
		Environment:       env,
		Host:              p.Host,
		Port:              p.Port,
		Username:          p.Username,
		HasPassword:       p.Password != "" || p.IsDemo,
		DefaultDB:         p.DefaultDB,
		FilePath:          p.FilePath,
		SSLEnabled:        p.SSLEnabled,
		SSLMode:           p.SSLMode,
		SSHTunnelServerID: p.SSHTunnelServerID,
		Role:              role,
		MFARequired:       p.MFARequired,
		IsDemo:            p.IsDemo,
		Connected:         connected,
		CreatedAt:         p.CreatedAt,
		UpdatedAt:         p.UpdatedAt,
	}
}

// ColumnDef describes a table column for Table Designer, Grid, and ERD.
type ColumnDef struct {
	Name          string `json:"name"`
	Type          string `json:"type"`
	Nullable      bool   `json:"nullable"`
	DefaultValue  string `json:"defaultValue,omitempty"`
	PrimaryKey    bool   `json:"primaryKey"`
	AutoIncrement bool   `json:"autoIncrement"`
	Unique        bool   `json:"unique"`
	Comment       string `json:"comment,omitempty"`
}

// ForeignKeyDef describes a relational foreign key constraint (used in Table Designer & ERD).
type ForeignKeyDef struct {
	Name       string `json:"name"`
	Column     string `json:"column"`
	RefTable   string `json:"refTable"`
	RefColumn  string `json:"refColumn"`
	OnDelete   string `json:"onDelete,omitempty"`
	OnUpdate   string `json:"onUpdate,omitempty"`
}

// IndexDef describes a table index.
type IndexDef struct {
	Name    string   `json:"name"`
	Columns []string `json:"columns"`
	Unique  bool     `json:"unique"`
	Method  string   `json:"method,omitempty"`
}

// TableSchema holds complete structural metadata for a table.
type TableSchema struct {
	Name        string          `json:"name"`
	RowCount    int64           `json:"rowCount"`
	SizeBytes   int64           `json:"sizeBytes"`
	Engine      string          `json:"engine,omitempty"`
	Columns     []ColumnDef     `json:"columns"`
	ForeignKeys []ForeignKeyDef `json:"foreignKeys"`
	Indexes     []IndexDef      `json:"indexes"`
	Constraints []string        `json:"constraints,omitempty"`
	PosX        float64         `json:"posX,omitempty"`
	PosY        float64         `json:"posY,omitempty"`
}

// DBObject represents a View, Stored Procedure, Function, Trigger, Event, or Index.
type DBObject struct {
	Name       string `json:"name"`
	Kind       string `json:"kind"` // "view" | "procedure" | "function" | "trigger" | "event" | "index"
	Table      string `json:"table,omitempty"`
	Definition string `json:"definition"`
	CreatedAt  string `json:"createdAt,omitempty"`
}

// DatabaseInfo summarizes a single database on a server.
type DatabaseInfo struct {
	Name        string `json:"name"`
	SizeBytes   int64  `json:"sizeBytes"`
	TablesCount int    `json:"tablesCount"`
	ViewsCount  int    `json:"viewsCount"`
	Charset     string `json:"charset,omitempty"`
}

// SchemaSnapshot represents the full Explorer tree for a selected database.
type SchemaSnapshot struct {
	ProfileID  string         `json:"profileId"`
	Database   string         `json:"database"`
	Databases  []DatabaseInfo `json:"databases"`
	Tables     []TableSchema  `json:"tables"`
	Views      []DBObject     `json:"views"`
	Procedures []DBObject     `json:"procedures"`
	Functions  []DBObject     `json:"functions"`
	Triggers   []DBObject     `json:"triggers"`
	Events     []DBObject     `json:"events"`
	Indexes    []DBObject     `json:"indexes"`
}

// TableDataQuery specifies filtering, sorting, and pagination for the Data Grid.
type TableDataQuery struct {
	Search    string `json:"search"`
	FilterCol string `json:"filterCol"`
	FilterVal string `json:"filterVal"`
	SortBy    string `json:"sortBy"`
	SortDir   string `json:"sortDir"` // "ASC" | "DESC"
	Limit     int    `json:"limit"`
	Offset    int    `json:"offset"`
}

// TableDataResult returns tabular records for the spreadsheet Data Grid.
type TableDataResult struct {
	Table      string           `json:"table"`
	PrimaryKey string           `json:"primaryKey"`
	Columns    []ColumnDef      `json:"columns"`
	Rows       []map[string]any `json:"rows"`
	TotalCount int              `json:"totalCount"`
}

// QueryResult holds execution output, execution plan, and performance telemetry for SQL Query Studio.
type QueryResult struct {
	SQL              string           `json:"sql"`
	Columns          []string         `json:"columns"`
	Rows             []map[string]any `json:"rows"`
	RowsAffected     int64            `json:"rowsAffected"`
	DurationMs       int64            `json:"durationMs"`
	ExplainPlan      []string         `json:"explainPlan,omitempty"`
	PerformanceNotes []string         `json:"performanceNotes,omitempty"`
	ExecutedAt       string           `json:"executedAt"`
}

// SavedQuery stores a named or historical SQL snippet.
type SavedQuery struct {
	ID         string `json:"id"`
	Name       string `json:"name"`
	ProfileID  string `json:"profileId"`
	Database   string `json:"database"`
	SQL        string `json:"sql"`
	DurationMs int64  `json:"durationMs,omitempty"`
	IsSaved    bool   `json:"isSaved"`
	CreatedAt  string `json:"createdAt"`
}

// DBUser represents a database user/role and its scoped privileges.
type DBUser struct {
	Username   string          `json:"username"`
	Host       string          `json:"host,omitempty"`
	Role       string          `json:"role"`
	Superuser  bool            `json:"superuser"`
	Privileges []PrivilegeRule `json:"privileges"`
}

// PrivilegeRule defines a Global, Database, Table, or Column privilege grant.
type PrivilegeRule struct {
	Level      string   `json:"level"` // "global" | "database" | "table" | "column"
	Database   string   `json:"database,omitempty"`
	Table      string   `json:"table,omitempty"`
	Column     string   `json:"column,omitempty"`
	Privileges []string `json:"privileges"` // SELECT, INSERT, UPDATE, DELETE, ALL, etc.
}

// BackupRecord tracks a full, incremental, or scheduled database backup.
type BackupRecord struct {
	ID         string `json:"id"`
	ProfileID  string `json:"profileId"`
	Database   string `json:"database"`
	Kind       string `json:"kind"` // "full" | "incremental" | "scheduled"
	Compressed bool   `json:"compressed"`
	FileName   string `json:"fileName"`
	SizeBytes  int64  `json:"sizeBytes"`
	Status     string `json:"status"` // "queued" | "running" | "completed" | "failed"
	Error      string `json:"error,omitempty"`
	CreatedAt  string `json:"createdAt"`
}

// BackupSchedule defines an automated recurring backup rule.
type BackupSchedule struct {
	ID         string `json:"id"`
	ProfileID  string `json:"profileId"`
	Database   string `json:"database"`
	CronExpr   string `json:"cronExpr"`
	Kind       string `json:"kind"`
	Compressed bool   `json:"compressed"`
	Enabled    bool   `json:"enabled"`
}

// RunningQuery describes an active or slow query for Database Monitoring.
type RunningQuery struct {
	PID        int    `json:"pid"`
	User       string `json:"user"`
	Database   string `json:"database"`
	State      string `json:"state"`
	DurationMs int64  `json:"durationMs"`
	Slow       bool   `json:"slow"`
	SQL        string `json:"sql"`
}

// MonitorSnapshot provides real-time telemetry for Database Monitoring.
type MonitorSnapshot struct {
	ProfileID         string         `json:"profileId"`
	Database          string         `json:"database"`
	ActiveConnections int            `json:"activeConnections"`
	MaxConnections    int            `json:"maxConnections"`
	QueriesPerSec     float64        `json:"queriesPerSec"`
	CacheHitRatio     float64        `json:"cacheHitRatio"`
	CPUPercent        float64        `json:"cpuPercent"`
	MemoryMB          int64          `json:"memoryMb"`
	DatabaseSizeBytes int64          `json:"databaseSizeBytes"`
	TableSizes        map[string]int64 `json:"tableSizes"`
	RunningQueries    []RunningQuery `json:"runningQueries"`
	SlowQueries       []RunningQuery `json:"slowQueries"`
	Timestamp         string         `json:"timestamp"`
}

// AuditEntry logs security-sensitive and administrative actions in Zuno Database Manager.
type AuditEntry struct {
	ID        string `json:"id"`
	Timestamp string `json:"timestamp"`
	Actor     string `json:"actor"`
	Role      string `json:"role"`
	ProfileID string `json:"profileId"`
	Database  string `json:"database,omitempty"`
	Action    string `json:"action"`
	Target    string `json:"target"`
	Status    string `json:"status"`
	Details   string `json:"details,omitempty"`
}

// AIRequest represents a prompt to the Zuno AI Database Assistant.
type AIRequest struct {
	Task      string     `json:"task"` // "nl2sql" | "explain" | "optimize" | "create_table" | "suggest_indexes" | "troubleshoot"
	Engine    EngineType `json:"engine"`
	Database  string     `json:"database"`
	Prompt    string     `json:"prompt"`
	SQL       string     `json:"sql,omitempty"`
}

// AIResponse holds generated SQL, explanations, index suggestions, and troubleshooting guidance.
type AIResponse struct {
	Task        string   `json:"task"`
	SQL         string   `json:"sql,omitempty"`
	Explanation string   `json:"explanation"`
	Suggestions []string `json:"suggestions,omitempty"`
}
