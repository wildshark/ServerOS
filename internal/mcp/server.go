package mcp

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"serveros/internal/modules"
	"serveros/internal/sshcore"
)

// Server implements a Model Context Protocol (MCP) JSON-RPC 2.0 server over stdio.
type Server struct {
	manager *sshcore.Manager
}

// NewServer creates a new MCP server backed by sshcore.Manager.
func NewServer(manager *sshcore.Manager) *Server {
	return &Server{manager: manager}
}

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

// ToolDescriptor describes an MCP tool for tools/list.
type ToolDescriptor struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	InputSchema map[string]any `json:"inputSchema"`
}

// Tools returns all MCP tools exposed by ServerOS.
func Tools() []ToolDescriptor {
	strProp := func(desc string) map[string]any { return map[string]any{"type": "string", "description": desc} }
	return []ToolDescriptor{
		{
			Name:        "list_servers",
			Description: "List all saved Linux server profiles and their SSH connection status.",
			InputSchema: map[string]any{"type": "object", "properties": map[string]any{}},
		},
		{
			Name:        "connect_server",
			Description: "Connect to a saved Linux server profile over plain SSH (or Demo mode).",
			InputSchema: map[string]any{"type": "object", "properties": map[string]any{"serverId": strProp("Server profile ID")}, "required": []string{"serverId"}},
		},
		{
			Name:        "server_overview",
			Description: "Get hostname, OS, kernel, uptime, CPU, RAM, and load average for a connected server.",
			InputSchema: map[string]any{"type": "object", "properties": map[string]any{"serverId": strProp("Server profile ID")}, "required": []string{"serverId"}},
		},
		{
			Name:        "exec_command",
			Description: "Execute a shell command on a connected Linux server over plain SSH.",
			InputSchema: map[string]any{"type": "object", "properties": map[string]any{"serverId": strProp("Server profile ID"), "command": strProp("Shell command to execute")}, "required": []string{"serverId", "command"}},
		},
		{
			Name:        "list_files",
			Description: "List files and directories at a POSIX path over SFTP.",
			InputSchema: map[string]any{"type": "object", "properties": map[string]any{"serverId": strProp("Server profile ID"), "path": strProp("Absolute POSIX directory path")}, "required": []string{"serverId", "path"}},
		},
		{
			Name:        "read_file",
			Description: "Read a file from the remote Linux server over SFTP.",
			InputSchema: map[string]any{"type": "object", "properties": map[string]any{"serverId": strProp("Server profile ID"), "path": strProp("Absolute POSIX file path")}, "required": []string{"serverId", "path"}},
		},
		{
			Name:        "list_services",
			Description: "List systemd services on the connected Linux server.",
			InputSchema: map[string]any{"type": "object", "properties": map[string]any{"serverId": strProp("Server profile ID")}, "required": []string{"serverId"}},
		},
		{
			Name:        "control_service",
			Description: "Start, stop, restart, or reload a systemd service.",
			InputSchema: map[string]any{"type": "object", "properties": map[string]any{"serverId": strProp("Server profile ID"), "unit": strProp("Systemd unit name"), "action": strProp("start|stop|restart|reload")}, "required": []string{"serverId", "unit", "action"}},
		},
		{
			Name:        "list_docker",
			Description: "List Docker containers on the connected Linux server.",
			InputSchema: map[string]any{"type": "object", "properties": map[string]any{"serverId": strProp("Server profile ID")}, "required": []string{"serverId"}},
		},
		{
			Name:        "get_logs",
			Description: "Fetch recent journalctl logs, optionally filtered by systemd unit.",
			InputSchema: map[string]any{"type": "object", "properties": map[string]any{"serverId": strProp("Server profile ID"), "unit": strProp("Optional systemd unit name")}},
		},
		{
			Name:        "list_ports",
			Description: "List listening TCP/UDP sockets (ss -tulnp) on the connected server.",
			InputSchema: map[string]any{"type": "object", "properties": map[string]any{"serverId": strProp("Server profile ID")}, "required": []string{"serverId"}},
		},
		{
			Name:        "security_summary",
			Description: "Inspect UFW firewall rules, fail2ban status, and recent/failed SSH logins.",
			InputSchema: map[string]any{"type": "object", "properties": map[string]any{"serverId": strProp("Server profile ID")}, "required": []string{"serverId"}},
		},
	}
}

// ServeStdio runs the MCP JSON-RPC 2.0 loop on stdin/stdout.
func (s *Server) ServeStdio(in io.Reader, out io.Writer) error {
	if in == nil {
		in = os.Stdin
	}
	if out == nil {
		out = os.Stdout
	}
	scanner := bufio.NewScanner(in)
	scanner.Buffer(make([]byte, 0, 64*1024), 8*1024*1024)
	enc := json.NewEncoder(out)

	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var req rpcRequest
		if err := json.Unmarshal([]byte(line), &req); err != nil {
			_ = enc.Encode(rpcResponse{
				JSONRPC: "2.0",
				Error:   &rpcError{Code: -32700, Message: "parse error"},
			})
			continue
		}
		if len(req.ID) == 0 || string(req.ID) == "null" {
			continue // notification
		}
		resp := s.HandleRequest(req)
		if err := enc.Encode(resp); err != nil {
			return err
		}
	}
	return scanner.Err()
}

// HandleRequest processes a single MCP JSON-RPC request.
func (s *Server) HandleRequest(req rpcRequest) rpcResponse {
	switch req.Method {
	case "initialize":
		return rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]any{
				"protocolVersion": "2024-11-05",
				"capabilities":    map[string]any{"tools": map[string]any{}},
				"serverInfo":      map[string]any{"name": "serveros-mcp", "version": "1.1.0"},
			},
		}
	case "ping":
		return rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: map[string]any{}}
	case "tools/list":
		return rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: map[string]any{"tools": Tools()}}
	case "tools/call":
		var p struct {
			Name      string         `json:"name"`
			Arguments map[string]any `json:"arguments"`
		}
		if err := json.Unmarshal(req.Params, &p); err != nil {
			return rpcResponse{JSONRPC: "2.0", ID: req.ID, Error: &rpcError{Code: -32602, Message: "invalid params"}}
		}
		res, err := s.callTool(p.Name, p.Arguments)
		if err != nil {
			return rpcResponse{
				JSONRPC: "2.0",
				ID:      req.ID,
				Result: map[string]any{
					"isError": true,
					"content": []map[string]string{{"type": "text", "text": err.Error()}},
				},
			}
		}
		raw, _ := json.MarshalIndent(res, "", "  ")
		return rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]any{
				"content": []map[string]string{{"type": "text", "text": string(raw)}},
			},
		}
	default:
		return rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Error:   &rpcError{Code: -32601, Message: fmt.Sprintf("method not found: %s", req.Method)},
		}
	}
}

func (s *Server) callTool(name string, args map[string]any) (any, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	str := func(k string) string {
		if v, ok := args[k].(string); ok {
			return v
		}
		return ""
	}

	if name == "list_servers" {
		return s.manager.ListProfiles(), nil
	}
	if name == "connect_server" {
		sess, err := s.manager.Connect(str("serverId"))
		if err != nil {
			return nil, err
		}
		return sess.Profile(), nil
	}

	sid := str("serverId")
	if sid == "" {
		return nil, errors.New("serverId is required")
	}
	sess, err := s.manager.GetSession(sid)
	if err != nil {
		// Auto-connect if profile exists (e.g. fresh stdio MCP invocation)
		sess, err = s.manager.Connect(sid)
		if err != nil {
			return nil, err
		}
	}

	switch name {
	case "server_overview":
		return modules.GetOverview(ctx, sess)
	case "exec_command":
		cmd := str("command")
		if strings.TrimSpace(cmd) == "" {
			return nil, errors.New("command is required")
		}
		return sess.Exec(ctx, cmd)
	case "list_files":
		return sess.SFTPList(str("path"))
	case "read_file":
		b, err := sess.SFTPRead(str("path"))
		if err != nil {
			return nil, err
		}
		return map[string]string{"path": str("path"), "content": string(b)}, nil
	case "list_services":
		return modules.ListServices(ctx, sess)
	case "control_service":
		return modules.ControlService(ctx, sess, str("unit"), str("action"))
	case "list_docker":
		return modules.ListContainers(ctx, sess)
	case "get_logs":
		out, err := modules.GetLogs(ctx, sess, str("unit"), 100)
		if err != nil {
			return nil, err
		}
		return map[string]string{"logs": out}, nil
	case "list_ports":
		return modules.ListPorts(ctx, sess)
	case "security_summary":
		return modules.GetSecuritySummary(ctx, sess)
	default:
		return nil, fmt.Errorf("unknown tool: %s", name)
	}
}
