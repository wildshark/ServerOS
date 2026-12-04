package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"zuno/internal/dbmanager"
)

func writeDBError(w http.ResponseWriter, err error) {
	if errors.Is(err, dbmanager.ErrForbidden) {
		writeErr(w, http.StatusForbidden, err.Error())
		return
	}
	if errors.Is(err, dbmanager.ErrMFARequired) {
		writeErr(w, http.StatusPreconditionRequired, err.Error())
		return
	}
	writeErr(w, http.StatusBadRequest, err.Error())
}

func (s *Server) handleDBProfiles(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, s.db.ListProfiles())
	case http.MethodPost:
		var req dbmanager.ConnectionProfile
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, "invalid JSON body")
			return
		}
		saved, err := s.db.SaveProfile(req)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, saved)
	default:
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleDBTestConnection(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var req dbmanager.ConnectionProfile
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	msg, err := s.db.TestConnection(r.Context(), req)
	if err != nil {
		writeDBError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": msg})
}

func (s *Server) handleDBSubroutes(w http.ResponseWriter, r *http.Request) {
	rest := strings.TrimPrefix(r.URL.Path, "/api/db/profiles/")
	parts := strings.SplitN(strings.Trim(rest, "/"), "/", 2)
	id := strings.TrimSpace(parts[0])
	if id == "" {
		writeErr(w, http.StatusNotFound, "profile ID required")
		return
	}

	if len(parts) == 1 {
		if r.Method == http.MethodDelete {
			if err := s.db.DeleteProfile(id); err != nil {
				writeErr(w, http.StatusNotFound, err.Error())
				return
			}
			writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
			return
		}
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}

	action := parts[1]
	switch action {
	case "connect":
		if r.Method != http.MethodPost {
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		prof, err := s.db.Connect(r.Context(), id)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, prof)

	case "disconnect":
		if r.Method != http.MethodPost {
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		_ = s.db.Disconnect(id)
		writeJSON(w, http.StatusOK, map[string]bool{"connected": false})

	case "schema":
		if r.Method != http.MethodGet {
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		snap, err := s.db.GetSchema(r.Context(), id, r.URL.Query().Get("db"))
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, snap)

	case "databases":
		if r.Method != http.MethodPost {
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		var req struct {
			Action  string `json:"action"` // create | rename | clone | drop
			Name    string `json:"name"`
			NewName string `json:"newName"`
			Charset string `json:"charset"`
			MFACode string `json:"mfaCode"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, "invalid JSON body")
			return
		}
		var err error
		switch req.Action {
		case "create":
			err = s.db.CreateDatabase(r.Context(), id, req.Name, req.Charset, req.MFACode)
		case "rename":
			err = s.db.RenameDatabase(r.Context(), id, req.Name, req.NewName, req.MFACode)
		case "clone":
			err = s.db.CloneDatabase(r.Context(), id, req.Name, req.NewName, req.MFACode)
		case "drop":
			err = s.db.DropDatabase(r.Context(), id, req.Name, req.MFACode)
		default:
			writeErr(w, http.StatusBadRequest, "unknown database action")
			return
		}
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"updated": true})

	case "tables":
		if r.Method != http.MethodPost {
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		var req struct {
			Action   string                `json:"action"` // create | alter | rename | duplicate | drop
			DB       string                `json:"db"`
			Schema   dbmanager.TableSchema `json:"schema"`
			OldName  string                `json:"oldName"`
			NewName  string                `json:"newName"`
			CopyData bool                  `json:"copyData"`
			MFACode  string                `json:"mfaCode"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 2<<20)).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, "invalid JSON body")
			return
		}
		var err error
		switch req.Action {
		case "create":
			err = s.db.SaveTable(r.Context(), id, req.DB, req.Schema, true)
		case "alter":
			err = s.db.SaveTable(r.Context(), id, req.DB, req.Schema, false)
		case "rename":
			err = s.db.RenameTable(r.Context(), id, req.DB, req.OldName, req.NewName)
		case "duplicate":
			err = s.db.DuplicateTable(r.Context(), id, req.DB, req.OldName, req.NewName, req.CopyData)
		case "drop":
			err = s.db.DropTable(r.Context(), id, req.DB, req.OldName, req.MFACode)
		default:
			writeErr(w, http.StatusBadRequest, "unknown table action")
			return
		}
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"updated": true})

	case "rows":
		switch r.Method {
		case http.MethodGet:
			q := r.URL.Query()
			limit, _ := strconv.Atoi(q.Get("limit"))
			offset, _ := strconv.Atoi(q.Get("offset"))
			res, err := s.db.QueryRows(r.Context(), id, q.Get("db"), q.Get("table"), dbmanager.TableDataQuery{
				Search:    q.Get("search"),
				FilterCol: q.Get("filterCol"),
				FilterVal: q.Get("filterVal"),
				SortBy:    q.Get("sortBy"),
				SortDir:   q.Get("sortDir"),
				Limit:     limit,
				Offset:    offset,
			})
			if err != nil {
				writeDBError(w, err)
				return
			}
			writeJSON(w, http.StatusOK, res)

		case http.MethodPost:
			var req struct {
				Action string           `json:"action"` // insert | update | delete
				DB     string           `json:"db"`
				Table  string           `json:"table"`
				Rows   []map[string]any `json:"rows"`
				PKCol  string           `json:"pkCol"`
				PKVal  any              `json:"pkVal"`
				PKVals []any            `json:"pkVals"`
				Values map[string]any   `json:"values"`
			}
			if err := json.NewDecoder(io.LimitReader(r.Body, 8<<20)).Decode(&req); err != nil {
				writeErr(w, http.StatusBadRequest, "invalid JSON body")
				return
			}
			switch req.Action {
			case "insert":
				n, err := s.db.InsertRows(r.Context(), id, req.DB, req.Table, req.Rows)
				if err != nil {
					writeDBError(w, err)
					return
				}
				writeJSON(w, http.StatusOK, map[string]int{"inserted": n})
			case "update":
				if err := s.db.UpdateRow(r.Context(), id, req.DB, req.Table, req.PKCol, req.PKVal, req.Values); err != nil {
					writeDBError(w, err)
					return
				}
				writeJSON(w, http.StatusOK, map[string]bool{"updated": true})
			case "delete":
				n, err := s.db.DeleteRows(r.Context(), id, req.DB, req.Table, req.PKCol, req.PKVals)
				if err != nil {
					writeDBError(w, err)
					return
				}
				writeJSON(w, http.StatusOK, map[string]int{"deleted": n})
			default:
				writeErr(w, http.StatusBadRequest, "unknown row action")
			}
		default:
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		}

	case "query":
		if r.Method != http.MethodPost {
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		var req struct {
			DB          string `json:"db"`
			SQL         string `json:"sql"`
			ExplainOnly bool   `json:"explainOnly"`
			MFACode     string `json:"mfaCode"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 2<<20)).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, "invalid JSON body")
			return
		}
		res, err := s.db.ExecuteSQL(r.Context(), id, req.DB, req.SQL, req.ExplainOnly, req.MFACode)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)

	case "objects":
		if r.Method != http.MethodPost {
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		var req struct {
			Action string             `json:"action"` // upsert | drop
			DB     string             `json:"db"`
			Object dbmanager.DBObject `json:"object"`
			Kind   string             `json:"kind"`
			Name   string             `json:"name"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, "invalid JSON body")
			return
		}
		var err error
		if req.Action == "drop" {
			err = s.db.DropObject(r.Context(), id, req.DB, req.Kind, req.Name)
		} else {
			err = s.db.UpsertObject(r.Context(), id, req.DB, req.Object)
		}
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"updated": true})

	case "users":
		switch r.Method {
		case http.MethodGet:
			users, err := s.db.ListUsers(r.Context(), id)
			if err != nil {
				writeDBError(w, err)
				return
			}
			writeJSON(w, http.StatusOK, users)
		case http.MethodPost:
			var req struct {
				Action   string           `json:"action"` // upsert | delete
				User     dbmanager.DBUser `json:"user"`
				Password string           `json:"password"`
				Username string           `json:"username"`
				MFACode  string           `json:"mfaCode"`
			}
			if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
				writeErr(w, http.StatusBadRequest, "invalid JSON body")
				return
			}
			var err error
			if req.Action == "delete" {
				err = s.db.DeleteUser(r.Context(), id, req.Username, req.MFACode)
			} else {
				err = s.db.UpsertUser(r.Context(), id, req.User, req.Password, req.MFACode)
			}
			if err != nil {
				writeDBError(w, err)
				return
			}
			writeJSON(w, http.StatusOK, map[string]bool{"updated": true})
		default:
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		}

	case "import":
		if r.Method != http.MethodPost {
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		q := r.URL.Query()
		dbName := q.Get("db")
		tableName := q.Get("table")
		format := q.Get("format")
		var raw []byte

		ct := r.Header.Get("Content-Type")
		if strings.HasPrefix(ct, "multipart/form-data") {
			if err := r.ParseMultipartForm(32 << 20); err != nil {
				writeErr(w, http.StatusBadRequest, "invalid multipart upload")
				return
			}
			if dbName == "" {
				dbName = r.FormValue("db")
			}
			if tableName == "" {
				tableName = r.FormValue("table")
			}
			if format == "" {
				format = r.FormValue("format")
			}
			file, _, err := r.FormFile("file")
			if err != nil {
				writeErr(w, http.StatusBadRequest, "missing file field")
				return
			}
			raw, _ = io.ReadAll(io.LimitReader(file, 32<<20))
			_ = file.Close()
		} else {
			var req struct {
				DB      string `json:"db"`
				Table   string `json:"table"`
				Format  string `json:"format"`
				Content string `json:"content"`
			}
			if err := json.NewDecoder(io.LimitReader(r.Body, 16<<20)).Decode(&req); err != nil {
				writeErr(w, http.StatusBadRequest, "invalid JSON body")
				return
			}
			dbName, tableName, format = req.DB, req.Table, req.Format
			raw = []byte(req.Content)
		}

		imported, err := s.db.ImportData(r.Context(), id, dbName, tableName, format, raw)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]int{"imported": imported})

	case "export":
		if r.Method != http.MethodGet {
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		q := r.URL.Query()
		payload, ctype, fname, err := s.db.ExportData(r.Context(), id, q.Get("db"), q.Get("table"), q.Get("format"))
		if err != nil {
			writeDBError(w, err)
			return
		}
		w.Header().Set("Content-Type", ctype)
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", fname))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(payload)

	case "backups":
		switch r.Method {
		case http.MethodGet:
			writeJSON(w, http.StatusOK, s.db.ListBackups(id))
		case http.MethodPost:
			var req struct {
				Action     string `json:"action"` // create | restore
				DB         string `json:"db"`
				Kind       string `json:"kind"`
				Compressed bool   `json:"compressed"`
				BackupID   string `json:"backupId"`
				TargetDB   string `json:"targetDb"`
				MFACode    string `json:"mfaCode"`
			}
			if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
				writeErr(w, http.StatusBadRequest, "invalid JSON body")
				return
			}
			if req.Action == "restore" {
				applied, err := s.db.RestoreBackup(id, req.BackupID, req.TargetDB, req.MFACode)
				if err != nil {
					writeDBError(w, err)
					return
				}
				writeJSON(w, http.StatusOK, map[string]int{"restoredStatements": applied})
				return
			}
			rec, err := s.db.EnqueueBackup(id, req.DB, req.Kind, req.Compressed)
			if err != nil {
				writeDBError(w, err)
				return
			}
			writeJSON(w, http.StatusAccepted, rec)
		default:
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		}

	case "schedules":
		switch r.Method {
		case http.MethodGet:
			writeJSON(w, http.StatusOK, s.db.ListSchedules(id))
		case http.MethodPost:
			var req struct {
				Action   string                   `json:"action"` // save | delete
				Schedule dbmanager.BackupSchedule `json:"schedule"`
				ID       string                   `json:"id"`
			}
			if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
				writeErr(w, http.StatusBadRequest, "invalid JSON body")
				return
			}
			if req.Action == "delete" {
				s.db.DeleteSchedule(req.ID)
				writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
				return
			}
			req.Schedule.ProfileID = id
			saved, err := s.db.SaveSchedule(req.Schedule)
			if err != nil {
				writeDBError(w, err)
				return
			}
			writeJSON(w, http.StatusOK, saved)
		default:
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		}

	case "monitor":
		if r.Method != http.MethodGet {
			writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		snap, err := s.db.GetMonitorSnapshot(r.Context(), id, r.URL.Query().Get("db"))
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, snap)

	default:
		writeErr(w, http.StatusNotFound, "unknown database endpoint")
	}
}

func (s *Server) handleDBQueries(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, s.db.ListQueries(r.URL.Query().Get("profileId")))
	case http.MethodPost:
		var req dbmanager.SavedQuery
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, "invalid JSON body")
			return
		}
		saved, err := s.db.SaveQuery(req)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, saved)
	case http.MethodDelete:
		s.db.DeleteQuery(r.URL.Query().Get("id"))
		writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
	default:
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleDBAI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var req struct {
		ProfileID string               `json:"profileId"`
		Task      string               `json:"task"`
		Engine    dbmanager.EngineType `json:"engine"`
		Database  string               `json:"database"`
		Prompt    string               `json:"prompt"`
		SQL       string               `json:"sql"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	resp, err := s.db.AskAI(r.Context(), req.ProfileID, dbmanager.AIRequest{
		Task:     req.Task,
		Engine:   req.Engine,
		Database: req.Database,
		Prompt:   req.Prompt,
		SQL:      req.SQL,
	})
	if err != nil {
		writeDBError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleDBAudit(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 {
		limit = 100
	}
	writeJSON(w, http.StatusOK, s.db.ListAuditEntries(limit))
}

func (s *Server) handleDBMonitorWS(w http.ResponseWriter, r *http.Request) {
	profileID := r.URL.Query().Get("profileId")
	dbName := r.URL.Query().Get("db")
	if profileID == "" {
		writeErr(w, http.StatusBadRequest, "profileId query parameter required")
		return
	}
	conn, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()

	sendSnap := func() error {
		snap, sErr := s.db.GetMonitorSnapshot(r.Context(), profileID, dbName)
		if sErr != nil {
			return sErr
		}
		_ = conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
		return conn.WriteJSON(snap)
	}

	if err := sendSnap(); err != nil {
		return
	}

	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			if _, _, rErr := conn.ReadMessage(); rErr != nil {
				return
			}
		}
	}()

	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-done:
			return
		case <-r.Context().Done():
			return
		case <-ticker.C:
			if err := sendSnap(); err != nil {
				return
			}
		}
	}
}
