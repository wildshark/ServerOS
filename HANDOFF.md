# Zuno — Engineering Handoff

## Goal
Deliver **Zuno** (`v2.14.0`), a browser- and WebView2-hosted Linux server & local workstation desktop OS built with Go 1.27 (`net/http`, `golang.org/x/crypto/ssh`, `pkg/sftp`, `gorilla/websocket`, `go-webview2`, pure-Go `lib/pq` & `go-sql-driver/mysql`) and React 19 + TypeScript + Vite + Tailwind CSS v4.

## Where Things Stand
- **Latest Release:** `v2.14.0` — all requested modules, UI fixes, and security hardening are implemented, verified, and compiled.
- **Binaries:** `zuno.exe` (CLI / HTTP / MCP server) and `zuno-desktop.exe` (standalone Windows WebView2 app) are built and up to date.
- **Tests:** `tsc --noEmit --noUnusedLocals --noUnusedParameters`, `npm --prefix web run build`, `go vet ./...`, and `go test -count=1 ./...` (9 packages) all pass.

## Key Modules & Files
- **Core Runtime & API:** `internal/app/bootstrap.go`, `internal/api/server.go`, `internal/api/db_handlers.go`, `internal/api/wsl_handlers.go`, `internal/security/`
- **Server & DevOps Modules:** `internal/sshcore/`, `internal/modules/`, `internal/browser/`, `internal/traffic/`, `internal/s3store/`, `internal/mcp/`
- **Zuno Database Manager:** `internal/dbmanager/` (`types.go`, `formats.go`, `ai.go`, `demo_store.go`, `manager.go`) and `web/src/apps/DatabaseManagerApp.tsx` + `web/src/apps/dbmanager/`
- **WSL & Local Shells:** `internal/wsl/` (`types.go`, `manager.go`, `pty_windows.go`, `pty_other.go`) and `web/src/apps/WSLApp.tsx` + `web/src/apps/TerminalApp.tsx`
- **Desktop Shell & Notifications:** `web/src/App.tsx`, `web/src/components/DesktopWindow.tsx`, `web/src/components/ClipboardMenu.tsx`, `web/src/components/NotificationCenter.tsx`

## What Changed Recently
- Removed stale build artifacts (`zuno-desktop.exe~`, `zuno-desktop.zip`) and unused `coord` struct in `internal/wsl/pty_windows.go`.
- Fixed right-click Copy/Cut/Paste context menu scoping across windows, terminals, and editors.
- Added WSL Integration Support (`v2.13.0`), Multi-Terminal Support (`v2.11.0`), Actionable Notification Pop-ups (`v2.12.0` / `v2.14.0`), and Zuno Database Manager (`v2.10.0`).

## Next Steps
- Run `./zuno.exe` (Web UI at `http://127.0.0.1:8443`) or launch `./zuno-desktop.exe` for standalone desktop use.
- Optionally configure `ZUNO_SYSTEM_PG_DSN` in `.env` if persisting Zuno DB Manager audit logs to an external PostgreSQL instance.
