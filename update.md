# Release & Update History

| Version | Build | Release Date | Summary | Developer Notes |
| :--- | :--- | :--- | :--- | :--- |
| 1.0.0 | 1 | 2026-11-29 | Initial Enterprise Release of ServerOS | Full Desktop OS UI + Go SSH/SFTP/PTY/Tunnel backend + 14 Linux server apps + Demo Mode + AES-256-GCM Vault |
| 1.1.0 | 2 | 2026-11-29 | Kali Linux UI Theme, Whisker Menu & Virtual Workspaces | Added Kali Dragon wallpaper & grid, categorized Applications menu, 4 virtual workspaces, Xfce window taskbar, and Kali two-line terminal prompt |
| 1.2.0 | 3 | 2026-11-29 | MCP Server, Gemini CLI & OpenCode CLI Integration | Added `serveros mcp` stdio JSON-RPC 2.0 server, `serveros cli-config`, `/api/mcp/info`, and the MCP & AI CLIs desktop app |
| 1.3.0 | 4 | 2026-11-29 | S3 Storage UI & Encrypted Configuration | Added `internal/s3store` (AES-256-GCM encrypted S3 profiles + AWS SigV4 client + Demo S3), `/api/s3/profiles/*` API, and `S3App` UI |
| 1.4.0 | 5 | 2026-11-29 | Custom Wallpapers & Drag-and-Drop Desktop Icons | Added `WallpaperModal` (5 presets, custom image upload/URL, Dragon toggle, dim slider), desktop right-click menu, and snap-to-grid draggable desktop icons |
| 1.5.0 | 6 | 2026-11-29 | Configurable Taskbar Position & Auto-Hide | Added `left` / `right` / `bottom` taskbar dock positioning, edge-hover auto-hide mode, maximized window margin awareness, and `localStorage` persistence |
| 1.6.0 | 7 | 2026-11-29 | Taskbar-to-Desktop Shortcuts & Removal | Added creating desktop shortcuts exclusively from taskbar icons (right-click or drag-to-desktop) and removing desktop shortcuts via hover `×` badge or right-click menu |
| 1.7.0 | 8 | 2026-11-29 | Native Windows Standalone App (`serveros-desktop.exe`) | Added `internal/app` shared bootstrap and `cmd/serveros-desktop` using `go-webview2` (pure Go, no CGO, `-H windowsgui`) for a browser-free standalone Windows `.exe` |
| 1.8.0 | 9 | 2026-11-29 | Git Repository, Dockerfile & Docker Compose | Initialized Git (`main`), added multi-stage non-root `Dockerfile`, `docker-compose.yml` with persistent volume, and `.dockerignore` |
