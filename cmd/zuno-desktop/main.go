//go:build windows

package main

import (
	"context"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/jchv/go-webview2"

	"zuno/internal/app"
	"zuno/internal/config"
)

func main() {
	cfg := config.Load()
	rt, err := app.Init(cfg)
	if err != nil {
		log.Fatalf("startup failed: %v", err)
	}
	defer rt.Manager.CloseAll()
	if rt.DB != nil {
		defer rt.DB.Close()
	}

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		log.Fatalf("listen loopback: %v", err)
	}
	addr := ln.Addr().String()
	origin := "http://" + addr

	srv := &http.Server{
		Handler:           rt.Handler(origin),
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		if err := srv.Serve(ln); err != nil && err != http.ErrServerClosed {
			log.Printf("http server error: %v", err)
		}
	}()

	dataPath := filepath.Join(cfg.DataDir, "webview2")
	_ = os.MkdirAll(dataPath, 0700)

	w := webview2.NewWithOptions(webview2.WebViewOptions{
		Debug:     false,
		AutoFocus: true,
		DataPath:  dataPath,
		WindowOptions: webview2.WindowOptions{
			Title:  "Zuno — Linux Server Desktop",
			Width:  1400,
			Height: 880,
			Center: true,
		},
	})
	if w == nil {
		log.Fatal("failed to initialize WebView2 (ensure Microsoft Edge WebView2 Runtime is installed)")
	}
	defer w.Destroy()

	w.Navigate(origin + "/")
	w.Run()

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
}
