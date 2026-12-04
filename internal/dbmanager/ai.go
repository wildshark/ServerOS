package dbmanager

import (
	"fmt"
	"strings"
)

// RunAIAssistant executes schema-aware SQL generation, explanation, optimization, index advice, and troubleshooting.
func RunAIAssistant(req AIRequest, schema SchemaSnapshot) AIResponse {
	task := strings.ToLower(strings.TrimSpace(req.Task))
	prompt := strings.TrimSpace(req.Prompt)
	sqlIn := strings.TrimSpace(req.SQL)

	switch task {
	case "nl2sql":
		return generateNL2SQL(req.Engine, prompt, schema)
	case "explain":
		return explainSQL(req.Engine, sqlIn, prompt)
	case "optimize":
		return optimizeSQL(req.Engine, sqlIn, schema)
	case "create_table":
		return generateTableDDL(req.Engine, prompt)
	case "suggest_indexes":
		return suggestIndexes(req.Engine, sqlIn, schema)
	default:
		return troubleshootDB(req.Engine, prompt, schema)
	}
}

func generateNL2SQL(engine EngineType, prompt string, schema SchemaSnapshot) AIResponse {
	low := strings.ToLower(prompt)

	// Match mentioned tables in the active schema
	var matched []TableSchema
	for _, tbl := range schema.Tables {
		if strings.Contains(low, strings.ToLower(tbl.Name)) ||
			strings.Contains(low, strings.TrimSuffix(strings.ToLower(tbl.Name), "s")) {
			matched = append(matched, tbl)
		}
	}
	if len(matched) == 0 && len(schema.Tables) > 0 {
		matched = append(matched, schema.Tables[0])
	}

	limitClause := "LIMIT 50"
	primary := TableSchema{Name: "records"}
	if len(matched) > 0 {
		primary = matched[0]
	}

	// Check if two matched tables share a Foreign Key relationship for automatic JOIN generation
	if len(matched) >= 2 {
		t1, t2 := matched[0], matched[1]
		for _, fk := range t1.ForeignKeys {
			if strings.EqualFold(fk.RefTable, t2.Name) {
				sql := fmt.Sprintf(
					"SELECT a.*, b.*\nFROM %s a\nJOIN %s b ON a.%s = b.%s\nORDER BY a.%s DESC\n%s;",
					t1.Name, t2.Name, fk.Column, fk.RefColumn, firstColName(t1), limitClause,
				)
				return AIResponse{
					Task:        "nl2sql",
					SQL:         sql,
					Explanation: fmt.Sprintf("Joined `%s` with `%s` using detected foreign key `%s.%s -> %s.%s` for %s.", t1.Name, t2.Name, t1.Name, fk.Column, t2.Name, fk.RefColumn, engine),
					Suggestions: []string{
						fmt.Sprintf("Ensure an index exists on %s(%s) for fast join lookups.", t1.Name, fk.Column),
					},
				}
			}
		}
		for _, fk := range t2.ForeignKeys {
			if strings.EqualFold(fk.RefTable, t1.Name) {
				sql := fmt.Sprintf(
					"SELECT a.*, b.*\nFROM %s a\nJOIN %s b ON b.%s = a.%s\nORDER BY a.%s DESC\n%s;",
					t1.Name, t2.Name, fk.Column, fk.RefColumn, firstColName(t1), limitClause,
				)
				return AIResponse{
					Task:        "nl2sql",
					SQL:         sql,
					Explanation: fmt.Sprintf("Joined `%s` with `%s` using foreign key `%s.%s -> %s.%s`.", t1.Name, t2.Name, t2.Name, fk.Column, t1.Name, fk.RefColumn),
				}
			}
		}
	}

	if strings.Contains(low, "count") || strings.Contains(low, "summary") || strings.Contains(low, "group") {
		groupCol := findGroupColumn(primary)
		sql := fmt.Sprintf(
			"SELECT %s, COUNT(*) AS total_count\nFROM %s\nGROUP BY %s\nORDER BY total_count DESC;",
			groupCol, primary.Name, groupCol,
		)
		return AIResponse{
			Task:        "nl2sql",
			SQL:         sql,
			Explanation: fmt.Sprintf("Generated an aggregation query grouping `%s` by `%s`.", primary.Name, groupCol),
		}
	}

	orderCol := firstColName(primary)
	whereClause := ""
	for _, col := range primary.Columns {
		if strings.Contains(low, "active") && strings.EqualFold(col.Name, "status") {
			whereClause = "\nWHERE status = 'active'"
			break
		}
	}

	sql := fmt.Sprintf("SELECT *\nFROM %s%s\nORDER BY %s DESC\n%s;", primary.Name, whereClause, orderCol, limitClause)
	return AIResponse{
		Task:        "nl2sql",
		SQL:         sql,
		Explanation: fmt.Sprintf("Generated %s query against `%s` ordered by `%s`.", strings.ToUpper(string(engine)), primary.Name, orderCol),
		Suggestions: []string{
			"Replace SELECT * with explicit column names in production workloads to reduce network I/O.",
		},
	}
}

func explainSQL(engine EngineType, sqlIn, prompt string) AIResponse {
	q := sqlIn
	if q == "" {
		q = prompt
	}
	up := strings.ToUpper(q)
	var steps []string
	if strings.Contains(up, "SELECT") {
		steps = append(steps, "1. Projection (`SELECT`): Evaluates output expressions and selected columns.")
	}
	if strings.Contains(up, "FROM") {
		steps = append(steps, "2. Source (`FROM`): Reads rows from the target base table or view.")
	}
	if strings.Contains(up, "JOIN") {
		steps = append(steps, "3. Relational Join (`JOIN`): Matches related records across tables using join predicates.")
	}
	if strings.Contains(up, "WHERE") {
		steps = append(steps, "4. Filter (`WHERE`): Filters rows before grouping or sorting (uses B-Tree index if available).")
	}
	if strings.Contains(up, "GROUP BY") {
		steps = append(steps, "5. Aggregation (`GROUP BY`): Buckets matching rows and computes aggregate functions.")
	}
	if strings.Contains(up, "ORDER BY") {
		steps = append(steps, "6. Sort (`ORDER BY`): Orders result rows (may trigger filesort/sort node if unindexed).")
	}
	if strings.Contains(up, "INSERT") || strings.Contains(up, "UPDATE") || strings.Contains(up, "DELETE") {
		steps = append(steps, "DML Mutation: Modifies table rows within a transaction and updates associated indexes.")
	}
	if len(steps) == 0 {
		steps = append(steps, "Executes a database statement on "+string(engine)+".")
	}
	return AIResponse{
		Task:        "explain",
		Explanation: strings.Join(steps, "\n"),
		Suggestions: []string{
			"Run Execution Plan (`EXPLAIN`) in SQL Query Studio to verify index usage and row estimates.",
		},
	}
}

func optimizeSQL(engine EngineType, sqlIn string, schema SchemaSnapshot) AIResponse {
	up := strings.ToUpper(sqlIn)
	var tips []string
	rewritten := sqlIn

	if strings.Contains(up, "SELECT *") {
		tips = append(tips, "Avoid `SELECT *`: project only needed columns to enable covering index scans and lower memory usage.")
	}
	if strings.Contains(up, "LIKE '%") {
		tips = append(tips, "Leading wildcard `LIKE '%...'` prevents B-Tree index seeks. Consider full-text search (`GIN`/`tsvector` on PostgreSQL, `FULLTEXT` on MySQL/MariaDB).")
	}
	if !strings.Contains(up, "LIMIT") && strings.HasPrefix(strings.TrimSpace(up), "SELECT") {
		tips = append(tips, "Add a `LIMIT` clause for interactive queries to bound result-set memory and latency.")
		rewritten = strings.TrimRight(strings.TrimSpace(sqlIn), ";") + "\nLIMIT 100;"
	}
	if strings.Contains(up, "OR ") {
		tips = append(tips, "Predicates combined with `OR` across different columns can force full table scans; consider `UNION ALL` of indexed lookups.")
	}

	idxAdvice := suggestIndexes(engine, sqlIn, schema)
	tips = append(tips, idxAdvice.Suggestions...)
	if len(tips) == 0 {
		tips = append(tips, "Query structure looks clean. Verify cardinality and buffer hit ratio with EXPLAIN ANALYZE.")
	}

	return AIResponse{
		Task:        "optimize",
		SQL:         rewritten,
		Explanation: "Analyzed query predicates, projection, and active schema indexes for " + string(engine) + ".",
		Suggestions: tips,
	}
}

func generateTableDDL(engine EngineType, prompt string) AIResponse {
	low := strings.ToLower(prompt)
	tableName := "custom_entities"
	for _, word := range strings.Fields(low) {
		clean := strings.Trim(word, ",.:;\"'`()")
		if clean != "create" && clean != "table" && clean != "for" && clean != "a" && clean != "an" && len(clean) > 2 {
			tableName = clean
			break
		}
	}

	var ddl string
	switch engine {
	case EnginePostgres:
		ddl = fmt.Sprintf(`CREATE TABLE %s (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_%s_status ON %s (status);`, tableName, tableName, tableName)
	case EngineSQLite:
		ddl = fmt.Sprintf(`CREATE TABLE %s (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_%s_status ON %s (status);`, tableName, tableName, tableName)
	default: // MySQL / MariaDB
		ddl = fmt.Sprintf(`CREATE TABLE %s (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_%s_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`, tableName, tableName)
	}

	return AIResponse{
		Task:        "create_table",
		SQL:         ddl,
		Explanation: fmt.Sprintf("Generated normalized %s table DDL for `%s` with primary key, timestamps, and status index.", engine, tableName),
	}
}

func suggestIndexes(engine EngineType, sqlIn string, schema SchemaSnapshot) AIResponse {
	var suggestions []string
	var ddlLines []string

	for _, tbl := range schema.Tables {
		indexedCols := make(map[string]bool)
		for _, c := range tbl.Columns {
			if c.PrimaryKey || c.Unique {
				indexedCols[strings.ToLower(c.Name)] = true
			}
		}
		for _, idx := range tbl.Indexes {
			for _, c := range idx.Columns {
				indexedCols[strings.ToLower(c)] = true
			}
		}
		for _, fk := range tbl.ForeignKeys {
			if !indexedCols[strings.ToLower(fk.Column)] {
				idxStmt := fmt.Sprintf("CREATE INDEX idx_%s_%s ON %s (%s);", tbl.Name, fk.Column, tbl.Name, fk.Column)
				ddlLines = append(ddlLines, idxStmt)
				suggestions = append(suggestions, fmt.Sprintf("Foreign key `%s.%s` lacks a supporting index (speeds up JOINs and ON DELETE checks).", tbl.Name, fk.Column))
			}
		}
		for _, col := range tbl.Columns {
			low := strings.ToLower(col.Name)
			if (low == "status" || low == "email" || low == "created_at" || strings.HasSuffix(low, "_id")) && !indexedCols[low] {
				if sqlIn == "" || strings.Contains(strings.ToLower(sqlIn), low) {
					idxStmt := fmt.Sprintf("CREATE INDEX idx_%s_%s ON %s (%s);", tbl.Name, col.Name, tbl.Name, col.Name)
					ddlLines = append(ddlLines, idxStmt)
					suggestions = append(suggestions, fmt.Sprintf("Recommend B-Tree index on `%s(%s)` (%s) for frequent filtering/sorting.", tbl.Name, col.Name, engine))
				}
			}
		}
	}

	if len(suggestions) == 0 {
		suggestions = append(suggestions, "All foreign keys and high-selectivity filter columns already have supporting indexes.")
	}
	return AIResponse{
		Task:        "suggest_indexes",
		SQL:         strings.Join(ddlLines, "\n"),
		Explanation: fmt.Sprintf("Inspected %d table(s) on %s for unindexed foreign keys and filter/sort columns.", len(schema.Tables), engine),
		Suggestions: suggestions,
	}
}

func troubleshootDB(engine EngineType, prompt string, schema SchemaSnapshot) AIResponse {
	return AIResponse{
		Task: "troubleshoot",
		Explanation: fmt.Sprintf(
			"Diagnostic checklist for %s (%d tables in active schema):\n"+
				"• Connection / SSL: Verify host, port, firewall rules, and SSL mode (`disable` vs `require`).\n"+
				"• Lock Contention: Check the Monitoring tab for long-running transactions blocking DDL/DML.\n"+
				"• Slow Queries: Run `Suggest Indexes` to index foreign keys and `WHERE`/`ORDER BY` columns.\n"+
				"• Storage & Backups: Verify disk headroom and schedule automated compressed backups in Backup Manager.",
			engine, len(schema.Tables),
		),
		Suggestions: []string{
			"Open the Monitoring tab to inspect live connections and slow queries.",
			fmt.Sprintf("Prompt received: %q", truncateIdent(prompt, 120)),
		},
	}
}

func firstColName(t TableSchema) string {
	for _, c := range t.Columns {
		if c.PrimaryKey {
			return c.Name
		}
	}
	if len(t.Columns) > 0 {
		return t.Columns[0].Name
	}
	return "id"
}

func findGroupColumn(t TableSchema) string {
	for _, c := range t.Columns {
		low := strings.ToLower(c.Name)
		if low == "status" || low == "role" || low == "environment" || low == "category" || low == "engine" {
			return c.Name
		}
	}
	return firstColName(t)
}
