# Zuno Architecture

## Overview
**Zuno** is a browser-based Desktop Environment for Linux servers that operates **exclusively over plain SSH** (`golang.org/x/crypto/ssh` + `github.com/pkg/sftp`). **Nothing is installed on the target Linux server**—no agents, no daemons, no sidecars.

## Core Design Principles
1. **Zero Server Footprint**: Every capability uses standard SSH channels:
   - **Exec channels**: `systemctl`, `docker`, `journalctl`, `crontab`, `nginx`, `ss`, `df`, `lsblk`, `last`, `lastb`, `ufw`, `fail2ban-client`, `apt`/`dnf`/`pacman`/`apk`, `git`.
   - **PTY Shell + WebSocket**: Full interactive terminal powered by `xterm.js` over WebSocket.
   - **SFTP Subsystem**: File browsing, preview, inline editing, upload/download, permissions, and deletion.
   - **SSH Direct-TCPIP Tunnel**: Built-in **Browser** and **VS Code** apps proxy HTTP and WebSocket traffic through the SSH connection to `127.0.0.1:<port>` on the remote server (`/api/servers/{id}/browser/proxy` and `/api/servers/{id}/tunnel/{port}/*`), letting you inspect internal dashboards, Prometheus, Grafana, or `code-server` without exposing ports publicly.
2. **Demo / Sandbox Mode**: Includes an optional built-in **Demo Linux Server** (`demo://prod-eu-01.internal`) implementing the exact same `ServerSession` interface so the full OS desktop and all 14 apps can be explored and tested even without a live SSH host.
3. **Security Architecture**:
   - **Command Injection Prevention**: Every dynamic argument passed to remote shells is sanitized via strict allowlists (service names, container IDs, package names, git refs) and POSIX single-quote escaping (`shellQuote`).
   - **Path Traversal Prevention**: SFTP and file operations normalize paths and validate against traversal payloads; Browser proxy restricts targets to loopback (`127.0.0.1` / `localhost`) or explicitly permitted private ports over the SSH tunnel.
   - **Encrypted Credential Vault**: Saved server profiles are encrypted at rest using **AES-256-GCM** with a local key (`ZUNO_MASTER_KEY` or `0600` key file in `ZUNO_DATA_DIR`). Secrets are never returned in API responses.
   - **Host Key Verification**: Supports `known_hosts` verification and explicit fingerprint confirmation.
   - **Origin & Header Hardening**: Strict CORS/WebSocket Origin allowlist, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, and `Referrer-Policy: no-referrer`.

## Component Layers
- `cmd/zuno`: Entry point, `.env` configuration loader, HTTP/WebSocket server, graceful shutdown.
- `cmd/zuno-desktop`: Native Windows standalone desktop entry point using `go-webview2`.
- `internal/config`: Environment-based configuration (`ZUNO_ADDR`, `ZUNO_DATA_DIR`, `ZUNO_MASTER_KEY`, `ZUNO_ALLOWED_ORIGINS`, `ZUNO_ENABLE_DEMO`, with `SERVEROS_*` fallback).
- `internal/security`: AES-256-GCM vault, POSIX `shellQuote`, identifier validators, `ValidateLoopbackTarget`, `ValidateInternetURL`, HTTP security middleware.
- `internal/browser`: Local Chromium/Chrome/Edge discovery (`FindChromiumBinary`), headless CDP screencast + interactive input session (`StartSession`), and native Chromium window launcher (`OpenExternalWindow`).
- `internal/traffic`: Incoming HTTP/WS `Middleware` (`Hijacker`-safe), outgoing `WrapTransport` (`httptrace` source/dest IP capture), header & JSON secret redaction, suspicious payload/burst anomaly detector, and persisted minute-bucket analytics (`traffic_history.json`, `traffic.log`).
- `internal/sshcore`: `Session` interface, `SSHSession` (real SSH/SFTP/PTY/Tunnel), `DemoSession` (simulated Linux host), `Manager` (multi-server connection pool), and encrypted `ProfileStore`.
- `internal/modules`: 15 domain modules (`terminal`, `files`, `services`, `docker`, `logs`, `cron`, `nginx`, `ports`, `browser`, `disk`, `security`, `sshkeys`, `packages`, `git`, `tasks`) + `overview` telemetry.
- `internal/api`: REST + WebSocket handlers with standardized JSON responses (`{ok, data, error}`) and input validation.
- `internal/ui`: Embedded production React+Vite bundle (`embed.FS`).
- `web/`: React + TypeScript + Tailwind CSS + xterm.js Desktop OS interface with window manager, dock, top bar, Spotlight-style launcher, and dedicated apps.
- `internal/dbmanager/`: Multi-engine relational database administration service supporting MySQL, MariaDB, PostgreSQL, and SQLite (with SSH tunnel support, AES-256-GCM Vault credential storage, background gzipped backup queue, OpenXML `.xlsx`/`%PDF-1.4` I/O, AI query assistant, RBAC, MFA, and persistent audit trails).
