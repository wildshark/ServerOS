# Zuno — A Desktop for Your Linux Servers

**Version:** 2.0.0

## Introduction of Zuno
**Zuno** is a complete, Kali-inspired desktop operating system environment for managing your Linux servers **exclusively over plain SSH** (`golang.org/x/crypto/ssh` + `sftp`).  
**Nothing is installed on the target server** — no agents, no background daemons, no extra open ports.

You can run Zuno as a **standalone native Windows desktop application** (`zuno-desktop.exe` with zero external files or browser required), as a **local web server / MCP server** (`zuno.exe`), or inside **Docker / Docker Compose**.

---

## Why Zuno
- **Zero Server Footprint:** Works on any standard Linux machine with OpenSSH enabled. No agent installation, no root-only sidecars, and no extra attack surface.
- **One OS Instead of 12 Tools:** Replaces juggling separate SSH terminals, SFTP clients, `systemctl` cheatsheets, `journalctl` commands, `ss` lookups, SSH port-forwarding flags, and S3 consoles with one cohesive desktop.
- **Safe Local-First Security:** SSH keys, passwords, and S3 credentials are encrypted at rest with **AES-256-GCM**, remote commands use strict allowlists and POSIX `ShellQuote`, host keys are verified via `known_hosts` or explicit SHA-256 fingerprint confirmation, and the built-in Browser tunnels strictly to loopback (`127.0.0.1` / `localhost`) over SSH.
- **AI & Automation Ready:** Includes a built-in **MCP (Model Context Protocol)** stdio server (`zuno mcp`) with ready-to-use configs for **Gemini CLI** and **OpenCode CLI**.
- **Run Anywhere:** Double-click a single self-contained Windows executable (`zuno-desktop.exe`), launch the web UI, or deploy via `docker compose up -d --build`.

---

## Features

### 22 Integrated Desktop Apps
1. **HTTP Traffic** — Real-time incoming, outgoing, and VPS HTTP traffic monitor with request/response header & body inspection, credential redaction, source/destination IPs, protocols, response latency (`avg`/`p95`), bandwidth analytics, suspicious activity alerts, outgoing request probe, and historical JSON/CSV reporting.
2. **Task Manager** — Live Linux process table (`ps`), CPU/RAM/Swap performance sparklines, POSIX signal controls (`TERM`/`KILL`/`HUP`/`STOP`/`CONT`), and open Zuno window manager.
2. **Docker Sandbox** — One-click isolated Docker Sandbox management for **Claude CLI**, **OpenCode CLI**, and **Gemini CLI** across remote Linux VPS (SSH) and local Windows Docker Desktop/Engine, with automated Docker setup, confirmation prompts, and live deployment logs.
2. **ZunoCodeIDE** — Built-in Monaco Editor SFTP IDE with file tree, multi-tab editing, `Ctrl+S` save, integrated PTY terminal, Chromium-powered **VS Code Web (`vscode.dev` / `github.dev`)**, and full HTTP/WebSocket `code-server` / `code serve-web` SSH tunnel mode.
3. **VS Code Web** — Direct launcher for [https://vscode.dev/](https://vscode.dev/) powered by Zuno's Chromium engine.
3. **Notepad** — Lightweight multi-tab text editor with local auto-save, Find & Replace, Word Wrap, Import/Export, and SFTP Open/Save.
2. **Terminal** — Full `xterm.js` (`xterm-256color`) interactive PTY shell over WebSocket.
2. **Files (SFTP)** — Browse directories, inspect/edit files inline, create folders, and delete entries.
3. **Services** — Inspect `systemd` units and run `start`, `stop`, `restart`, or `reload`.
4. **Docker** — List containers, control container lifecycle, and view live logs.
5. **Logs** — Query and filter `journalctl` system and unit logs.
6. **Cron** — View, add, and remove scheduled `crontab` jobs.
7. **Nginx** — Inspect/edit `/etc/nginx/sites-enabled` virtual hosts and run `nginx -t`.
8. **Ports** — Inspect listening TCP/UDP sockets (`ss -tulnp`) and open internal ports in Browser.
10. **Browser** — Dual-mode Chromium internet browser (CDP screencast + interactive input + pop-out Chromium window) and SSH-tunneled HTTP reverse proxy (`direct-tcpip`) to `127.0.0.1:<port>`.
10. **Disk** — Visual storage bars and filesystem mount usage (`df -hT`).
11. **Login Security** — Inspect `ufw` firewall rules, `fail2ban` status, `last`, and `lastb`.
12. **SSH Keys** — View, authorize, and revoke `~/.ssh/authorized_keys`.
13. **Packages** — Search installed packages across `dpkg`, `rpm`, and `apk`.
14. **Git** — Inspect remote repository status, branch, commit, and run `fetch` / `pull`.
15. **S3 Storage** — Browse, preview, edit, upload, and delete objects across AWS S3, MinIO, Cloudflare R2, DigitalOcean Spaces, and Demo S3 using AWS SigV4 + AES-256-GCM encrypted profiles.
16. **MCP & AI CLIs** — Built-in `stdio` JSON-RPC 2.0 MCP server (`zuno mcp`) and config generator (`zuno cli-config`) for **Gemini CLI** and **OpenCode CLI**, plus **Docker Sandbox** container management.
17. **Zuno Database Manager** — Enterprise GUI database IDE for **MySQL, MariaDB, PostgreSQL, and SQLite** featuring environment-grouped SSL/SSH-tunneled connections, Explorer tree, Table Designer, spreadsheet Data Grid, Monaco SQL Query Studio with `EXPLAIN` plans, Visual ERD Designer (PNG/SVG/PDF export), User/Privilege RBAC (Global/DB/Table/Column), multi-format Import/Export (SQL/CSV/XLSX/JSON/XML/PDF), queued/scheduled compressed backups & Restore Wizard, real-time WebSocket monitoring, Zuno AI SQL Assistant, and MFA + audit trails.

### Kali Desktop OS Experience
- **Kali Xfce-Style Panel & Whisker Menu:** Categorized **Applications** launcher, 4 virtual workspaces (`1 | 2 | 3 | 4`), active workspace window taskbar, and `Ctrl+K` Spotlight launcher.
- **Window Manager:** Draggable, minimizable, maximizable windows with z-index focus stacking.
- **Customizable Desktop:** Built-in Kali/Matrix/Aurora wallpapers, custom image upload/URL with dim control, drag-and-drop snap-to-grid desktop shortcuts, taskbar-to-desktop shortcut creation/removal, **drag-and-drop VPS file & folder uploads to `/root/uploads/` with live progress and desktop file/folder icons (Open, Download `.zip`, Rename, Move, Delete)**, and configurable **Bottom / Left / Right** taskbar with **Auto-Hide**.
- **Built-in Demo Mode:** Pre-configured Demo Linux Server & Demo S3 bucket for instant offline exploration.

---

## Technology Stack
- **Backend:** Go 1.27 (`net/http`, `golang.org/x/crypto/ssh`, `github.com/pkg/sftp`, `github.com/gorilla/websocket`, `github.com/jchv/go-webview2`, `github.com/go-sql-driver/mysql`, `github.com/lib/pq`)
- **Frontend:** React 19, TypeScript, Vite 6, Tailwind CSS v4, `@xterm/xterm`, `lucide-react`
- **Security:** AES-256-GCM encrypted credential vault, POSIX `ShellQuote`, strict identifier allowlists, loopback-only SSH tunnel proxy, host key fingerprint verification.

## Setup & Run
1. Copy `.env.example` to `.env` and adjust settings if needed.
2. Build the frontend, CLI/Web server, and standalone Windows Desktop app:
   ```bash
   npm --prefix web run build
   go build -o zuno.exe ./cmd/zuno
   go build -ldflags="-H windowsgui" -o zuno-desktop.exe ./cmd/zuno-desktop
   ```
3. Run:
   - **Standalone Windows Desktop App (no browser or extra files needed):** double-click `zuno-desktop.exe`
   - **Web / MCP Server:** run `./zuno.exe` and open `http://127.0.0.1:8443`
   - **Docker / Docker Compose:**
     ```bash
     docker compose up -d --build
     ```
     Then open `http://localhost:8443` (data persists in the `zuno_data` volume).

## Architecture & Documentation
- [architecture.md](architecture.md)
- [uml.html](uml.html)
- [tasks.md](tasks.md)
- [bugs.md](bugs.md)
- [update.md](update.md)
- [vulnerability.md](vulnerability.md)
