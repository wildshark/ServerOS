# Project Tasks

| Date | Task | Status | Description | Remarks |
| :--- | :--- | :--- | :--- | :--- |
| 2026-11-29 | Initialize Go & React/Vite scaffold | Done | Created `go.mod`, `.env.example`, `web/package.json`, Tailwind v4 config | Zero server-side dependencies |
| 2026-11-29 | Implement Security Vault & Validators | Done | AES-256-GCM vault, `ShellQuote`, `ValidateIdentifier`, `ValidateLoopbackTarget` | Unit tested |
| 2026-11-29 | Implement SSH Core & Demo Session | Done | `SSHSession` (SSH+SFTP+PTY+Tunnel), `DemoSession`, `ProfileStore`, `Manager` | Supports TOFU host key verification |
| 2026-11-29 | Implement 14 Linux Server Modules | Done | Overview, Terminal, Files, Services, Docker, Logs, Cron, Nginx, Ports, Browser, Disk, Security, SSH Keys, Packages, Git | Pure SSH/SFTP |
| 2026-11-29 | Build Desktop OS UI | Done | Top bar, Desktop icon grid, Window Manager, Dock, Spotlight (`Ctrl+K`), 14 apps | Embedded via `embed.FS` |
| 2026-11-29 | Enterprise Docs & UML | Done | `README.md`, `architecture.md`, `uml.html`, `tasks.md`, `bugs.md`, `update.md`, `vulnerability.md` | Compliant with `AGENTS.md` |
| 2026-11-29 | Kali Linux UI Features | Done | Kali Dragon wallpaper, Whisker-style categorized Applications menu, 4 virtual workspaces, Xfce window taskbar, Kali terminal prompt | Released in v1.1.0 |
| 2026-11-29 | MCP, Gemini CLI & OpenCode CLI | Done | Implemented `internal/mcp` stdio server, `serveros mcp` & `serveros cli-config` commands, `/api/mcp/info`, and `MCPApp` UI | Released in v1.2.0 |
| 2026-11-29 | S3 Storage UI & Configuration | Done | Implemented `internal/s3store` (SigV4 + encrypted profiles + demo), `/api/s3/profiles/*` endpoints, and `S3App` UI | Released in v1.3.0 |
| 2026-11-29 | Custom Wallpaper & Drag-and-Drop Icons | Done | Added `WallpaperModal` (presets + image upload/URL + dim), desktop right-click menu, and draggable snap-to-grid desktop icons | Released in v1.4.0 |
| 2026-11-29 | Taskbar Position & Auto-Hide | Done | Added `bottom`/`left`/`right` dock positioning, edge-hover auto-hide, and `localStorage` persistence | Released in v1.5.0 |
| 2026-11-29 | Taskbar-Only Desktop Shortcuts & Removal | Done | Create shortcuts on desktop from taskbar (right-click or drag) and remove via hover `×` or context menu | Released in v1.6.0 |
| 2026-11-29 | Native Windows Standalone Desktop (`go-webview2`) | Done | Created `internal/app/bootstrap.go` and `cmd/serveros-desktop/main.go`, built `serveros-desktop.exe` with `-H windowsgui` | Released in v1.7.0 |
| 2026-11-29 | Git, Dockerfile & Docker Compose | Done | Initialized Git repository on `main`, created multi-stage `Dockerfile`, `docker-compose.yml`, and `.dockerignore` | Released in v1.8.0 |
| 2026-11-30 | Rebrand Application as Zuno | Done | Rebranded Go module (`zuno`), `cmd/zuno`, `cmd/zuno-desktop`, `ZUNO_*` env vars, MCP server (`zuno-mcp`), frontend UI, Docker configs, and docs | Released in v2.0.0 |
| 2026-11-30 | Help Menu, Window/Split Resizing, Clipboard & Background Sessions | Done | Added `Help:` menu (`About`, `Shortcut Key`, `Check for Update`, `Setting`), 8-direction & split-pane window resizing, Copy/Cut/Paste context menu, background virtual desktop execution, and `zuno_session_v1` persistence | Released in v2.1.0 |
| 2026-11-30 | All Servers Card Window & Real-Time Telemetry | Done | Added `AllServersApp` card grid with live CPU/RAM/Disk/IP polling, `PUT /api/servers/{id}`, and `ServerModal` add/edit/save/delete | Released in v2.2.0 |
| 2026-12-02 | Task Manager App & Process Control | Done | Added `internal/modules/processes.go`, `GET/POST /api/servers/{id}/tasks`, `DemoSession` process simulation, `TaskManagerApp` (Processes, Performance sparklines, Zuno Windows), and unit tests | Released in v2.3.0 |
| 2026-12-02 | Chromium Internet Browser Mode | Done | Added `internal/browser` (CDP screencast + input forwarding + external Chromium launch), `ValidateInternetURL`, `/api/browser/status`, `/api/browser/ws`, `/api/browser/open-external`, and dual-mode `BrowserApp` | Released in v2.4.0 |
| 2026-12-02 | Dedicated VS Code App & WS Tunnel | Done | Added `VSCodeApp` (bundled Monaco Editor + SFTP tree + integrated `TerminalApp` + `code-server` mode) and `/api/servers/{id}/tunnel/{port}/*` HTTP+WebSocket SSH proxy | Released in v2.5.0 |
| 2026-12-02 | Notepad App | Done | Added `NotepadApp` with multi-tab localStorage auto-save, Find & Replace, Word Wrap, Import/Export, and SFTP Open/Save | Released in v2.6.0 |
| 2026-12-02 | Docker Sandbox for MCP & AI CLIs | Done | Added `internal/modules/sandbox.go`, `/api/sandbox/status` & `/api/sandbox/jobs/*`, `DockerSandboxApp` (VPS + Windows Docker, Claude/OpenCode/Gemini CLIs, confirmation dialogs, live logs), and `MCPApp` tab | Released in v2.7.0 |
| 2026-12-03 | HTTP Traffic Monitor (Incoming, Outgoing & VPS) | Done | Added `internal/traffic/monitor.go`, `internal/modules/traffic.go`, `/api/traffic/*` & `/api/servers/{id}/traffic`, outgoing `WrapTransport` across S3 & SSH tunnels, anomaly/intrusion alerts, historical persistence, and `TrafficMonitorApp` | Released in v2.8.0 |
