package app

import (
	"fmt"
	"net/http"

	"serveros/internal/api"
	"serveros/internal/config"
	"serveros/internal/s3store"
	"serveros/internal/security"
	"serveros/internal/sshcore"
	"serveros/internal/ui"
)

// Runtime holds initialized core services for ServerOS.
type Runtime struct {
	Config  config.Config
	Manager *sshcore.Manager
	S3      *s3store.Store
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

	return &Runtime{
		Config:  cfg,
		Manager: manager,
		S3:      s3,
	}, nil
}

// Handler builds the hardened HTTP/WebSocket handler serving API + embedded SPA.
func (r *Runtime) Handler(extraOrigins ...string) http.Handler {
	origins := append([]string{}, r.Config.AllowedOrigins...)
	origins = append(origins, extraOrigins...)

	apiSrv := api.NewServer(r.Manager, r.S3, origins)
	mux := http.NewServeMux()
	apiSrv.Routes(mux)
	mux.Handle("/", ui.Handler())
	return security.SecurityHeadersMiddleware(mux)
}
