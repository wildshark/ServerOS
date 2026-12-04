package api

import (
	"encoding/json"
	"io"
	"net/http"

	"github.com/gorilla/websocket"

	"zuno/internal/wsl"
)

func (s *Server) handleWSLDistros(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	distros, available, err := s.wsl.ListDistros(r.Context())
	shells := s.wsl.ListLocalShells(r.Context())
	payload := map[string]any{
		"available": available,
		"distros":   distros,
		"shells":    shells,
	}
	if err != nil {
		payload["warning"] = err.Error()
	}
	writeJSON(w, http.StatusOK, payload)
}

func (s *Server) handleWSLDistroAction(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var req struct {
		Action string `json:"action"` // terminate | set-default | start-ssh
		Distro string `json:"distro"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	var err error
	switch req.Action {
	case "terminate":
		err = s.wsl.TerminateDistro(r.Context(), req.Distro)
	case "set-default":
		err = s.wsl.SetDefaultDistro(r.Context(), req.Distro)
	case "start-ssh":
		_, err = s.wsl.ExecWSL(r.Context(), req.Distro, "sudo service ssh start || /usr/sbin/sshd")
	default:
		writeErr(w, http.StatusBadRequest, "unknown WSL distro action")
		return
	}
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleWSLExec(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var req struct {
		Distro  string `json:"distro"`
		Command string `json:"command"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	res, err := s.wsl.ExecWSL(r.Context(), req.Distro, req.Command)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleWSLResources(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	metrics, err := s.wsl.GetResources(r.Context(), r.URL.Query().Get("distro"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, metrics)
}

func (s *Server) handleWSLContainers(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		list, err := s.wsl.ListContainers(r.Context(), r.URL.Query().Get("distro"))
		if err != nil {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, list)
	case http.MethodPost:
		var req struct {
			Distro string `json:"distro"`
			ID     string `json:"id"`
			Action string `json:"action"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, "invalid JSON body")
			return
		}
		res, err := s.wsl.ControlContainer(r.Context(), req.Distro, req.ID, req.Action)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, res)
	default:
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleWSLFilesList(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	entries, curPath, err := s.wsl.ListFiles(r.Context(), r.URL.Query().Get("distro"), r.URL.Query().Get("path"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"path": curPath, "entries": entries})
}

func (s *Server) handleWSLFilesRead(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	content, err := s.wsl.ReadFile(r.Context(), r.URL.Query().Get("distro"), r.URL.Query().Get("path"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"content": content})
}

func (s *Server) handleWSLFilesWrite(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	var req struct {
		Distro  string `json:"distro"`
		Path    string `json:"path"`
		Content string `json:"content"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if err := s.wsl.WriteFile(r.Context(), req.Distro, req.Path, req.Content); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"saved": true})
}

func (s *Server) handleWSLProfiles(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, http.StatusOK, s.wsl.ListProfiles())
	case http.MethodPost:
		var req wsl.TerminalProfile
		if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&req); err != nil {
			writeErr(w, http.StatusBadRequest, "invalid JSON body")
			return
		}
		saved, err := s.wsl.SaveProfile(req)
		if err != nil {
			writeErr(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusCreated, saved)
	case http.MethodDelete:
		s.wsl.DeleteProfile(r.URL.Query().Get("id"))
		writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
	default:
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
	}
}

func (s *Server) handleWSLTerminalWS(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	kind := q.Get("kind")
	if kind == "" {
		kind = "powershell"
	}
	cmdLine, workDir, env, err := s.wsl.BuildPTYCommand(kind, q.Get("distro"), q.Get("profileId"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	conn, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()

	pty, err := wsl.StartLocalPTY(cmdLine, workDir, env, 100, 30)
	if err != nil {
		_ = conn.WriteMessage(websocket.TextMessage, []byte("\r\n[Failed to start shell: "+err.Error()+"]\r\n"))
		return
	}
	defer pty.Close()

	done := make(chan struct{})
	go func() {
		defer close(done)
		buf := make([]byte, 4096)
		for {
			n, rErr := pty.Read(buf)
			if n > 0 {
				if wErr := conn.WriteMessage(websocket.BinaryMessage, buf[:n]); wErr != nil {
					return
				}
			}
			if rErr != nil {
				return
			}
		}
	}()

	for {
		mt, msg, rErr := conn.ReadMessage()
		if rErr != nil {
			break
		}
		if mt == websocket.TextMessage {
			var resize struct {
				Type string `json:"type"`
				Cols int    `json:"cols"`
				Rows int    `json:"rows"`
			}
			if json.Unmarshal(msg, &resize) == nil && resize.Type == "resize" {
				_ = pty.Resize(resize.Cols, resize.Rows)
				continue
			}
		}
		if _, wErr := pty.Write(msg); wErr != nil {
			break
		}
	}
	<-done
}
