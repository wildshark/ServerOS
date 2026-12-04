package app

import (
	"fmt"
	"net/http"

	"zuno/internal/api"
	"zuno/internal/config"
	"zuno/internal/s3store"
	"zuno/internal/security"
	"zuno/internal/sshcore"
	"zuno/internal/traffic"
	"zuno/internal/ui"
)

// Runtime holds initialized core services for Zuno.
type Runtime struct {
	Config  config.Config
	Manager *sshcore.Manager
	S3      *s3store.Store
	Traffic *traffic.Monitor
}

// Init initializes Vault, SSH Manager, and S3 Store from Config.
func Init(cfg config.Config) (*Runtime, error) {
	vault, err := security.NewVault(cfg.DataDir, cfg.MasterKey)
	if err != nil {
		return nil, fmt.Errorf("initialize credential vault: %w", err)
	}

	store, err := sshcore.NewProfileStore(cfg.DataDir, vault)
	if err != nil {
		return nil, fmt.Errorf("initialize profile store: %w", err)
	}

	manager := sshcore.NewManager(store, cfg.EnableDemo)
	s3, err := s3store.NewStore(cfg.DataDir, vault, cfg.EnableDemo)
	if err != nil {
		manager.CloseAll()
		return nil, fmt.Errorf("initialize S3 store: %w", err)
	}

	mon := traffic.NewMonitor(cfg.DataDir)
	s3.SetTransport(mon.WrapTransport(http.DefaultTransport))

	return &Runtime{
		Config:  cfg,
		Manager: manager,
		S3:      s3,
		Traffic: mon,
	}, nil
}

// Handler builds the hardened HTTP/WebSocket handler serving API + embedded SPA.
func (r *Runtime) Handler(extraOrigins ...string) http.Handler {
	origins := append([]string{}, r.Config.AllowedOrigins...)
	origins = append(origins, extraOrigins...)

	apiSrv := api.NewServer(r.Manager, r.S3, origins)
	apiSrv.SetTrafficMonitor(r.Traffic)
	mux := http.NewServeMux()
	apiSrv.Routes(mux)
	mux.Handle("/", ui.Handler())
	h := security.SecurityHeadersMiddleware(mux)
	if r.Traffic != nil {
		h = r.Traffic.Middleware(h)
	}
	return h
}
