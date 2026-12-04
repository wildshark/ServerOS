package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"zuno/internal/app"
	"zuno/internal/config"
	"zuno/internal/mcp"
)

func main() {
	cfg := config.Load()
	rt, err := app.Init(cfg)
	if err != nil {
		log.Fatalf("startup failed: %v", err)
	}

	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "mcp":
			defer rt.Manager.CloseAll()
			srv := mcp.NewServer(rt.Manager)
			if err := srv.ServeStdio(os.Stdin, os.Stdout); err != nil {
				log.Fatalf("mcp stdio error: %v", err)
			}
			return
		case "cli-config":
			printCLIConfig()
			return
		}
	}

	srv := &http.Server{
		Addr:              cfg.Addr,
		Handler:           rt.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("Zuno Desktop listening on http://%s", cfg.Addr)
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("http server error: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
	if rt.DB != nil {
		rt.DB.Close()
	}
	rt.Manager.CloseAll()
}

func printCLIConfig() {
	exe, err := os.Executable()
	if err != nil {
		exe = "zuno"
	}
	exe = filepath.Clean(exe)

	out := map[string]any{
		"gemini_cli": map[string]any{
			"file": "~/.gemini/settings.json",
			"config": map[string]any{
				"mcpServers": map[string]any{
					"zuno": map[string]any{
						"command": exe,
						"args":    []string{"mcp"},
					},
				},
			},
		},
		"opencode_cli": map[string]any{
			"file": "~/.config/opencode/opencode.json",
			"config": map[string]any{
				"mcp": map[string]any{
					"zuno": map[string]any{
						"type":    "local",
						"command": []string{exe, "mcp"},
						"enabled": true,
					},
				},
			},
		},
	}
	b, _ := json.MarshalIndent(out, "", "  ")
	fmt.Println(string(b))
}
