# ServerOS — A Desktop for Your Linux Servers

**Version:** 1.0.0  
A browser-based operating system desktop for your Linux servers over **plain SSH** (`golang.org/x/crypto/ssh` + `sftp`). **Nothing to install on the server.**

## Features (14 Integrated OS Apps)
1. **Terminal** — Full `xterm.js` interactive PTY shell over WebSocket.
2. **Files (SFTP)** — Browse directories, inspect/edit files, create folders, delete entries.
3. **Services** — Manage `systemd` units (`start`, `stop`, `restart`).
4. **Docker** — List containers, control lifecycle, and view live container logs.
5. **Logs** — Query and filter `journalctl` system and unit logs.
6. **Cron** — View, add, and remove scheduled `crontab` jobs.
7. **Nginx** — Inspect/edit `/etc/nginx/sites-enabled` configs and run `nginx -t`.
8. **Ports** — Inspect listening TCP/UDP sockets (`ss -tulnp`) and open internal ports in Browser.
9. **Browser** — Built-in HTTP reverse proxy tunneled over SSH (`direct-tcpip`) to `127.0.0.1:<port>`.
10. **Disk** — Visual storage bars and filesystem mount usage (`df -hT`).
11. **Login Security** — Inspect `ufw` firewall rules, `fail2ban` status, `last`, and `lastb`.
12. **SSH Keys** — View, authorize, and revoke `~/.ssh/authorized_keys`.
13. **Packages** — Search installed packages across `dpkg`, `rpm`, and `apk`.
14. **Git** — Inspect remote repository status, branch, commit, and run `fetch` / `pull`.

## Technology Stack
- **Backend:** Go 1.27 (`net/http`, `golang.org/x/crypto/ssh`, `github.com/pkg/sftp`, `github.com/gorilla/websocket`)
- **Frontend:** React 19, TypeScript, Vite 6, Tailwind CSS v4, `@xterm/xterm`, `lucide-react`
- **Security:** AES-256-GCM encrypted credential vault, POSIX `ShellQuote`, strict identifier allowlists, loopback-only SSH tunnel proxy, host key fingerprint verification.

## Setup & Run
1. Copy `.env.example` to `.env` and adjust settings if needed.
2. Build the frontend, CLI/Web server, and standalone Windows Desktop app:
   ```bash
   npm --prefix web run build
   go build -o serveros.exe ./cmd/serveros
   go build -ldflags="-H windowsgui" -o serveros-desktop.exe ./cmd/serveros-desktop
   ```
3. Run:
   - **Standalone Windows Desktop App (no browser needed):** double-click `serveros-desktop.exe`
   - **Web / MCP Server:** run `./serveros.exe` and open `http://127.0.0.1:8443`
   - **Docker / Docker Compose:**
     ```bash
     docker compose up -d --build
     ```
     Then open `http://localhost:8443` (data persists in the `serveros_data` volume).

## Architecture & Documentation
- [architecture.md](architecture.md)
- [uml.html](uml.html)
- [tasks.md](tasks.md)
- [bugs.md](bugs.md)
- [update.md](update.md)
- [vulnerability.md](vulnerability.md)
