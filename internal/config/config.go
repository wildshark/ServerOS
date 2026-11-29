package config

import (
	"bufio"
	"os"
	"path/filepath"
	"strings"
)

// Config holds runtime configuration loaded from .env and environment variables.
type Config struct {
	Addr           string
	DataDir        string
	MasterKey      string
	AllowedOrigins []string
	EnableDemo     bool
}

// Load reads .env (if present) and constructs Config with secure defaults.
func Load() Config {
	loadDotEnv(".env")

	addr := getEnv("SERVEROS_ADDR", "127.0.0.1:8443")
	defaultDataDir := ".serveros"
	if cfgDir, err := os.UserConfigDir(); err == nil && cfgDir != "" {
		defaultDataDir = filepath.Join(cfgDir, "ServerOS")
	}
	dataDir := getEnv("SERVEROS_DATA_DIR", defaultDataDir)
	masterKey := os.Getenv("SERVEROS_MASTER_KEY")
	originsRaw := getEnv("SERVEROS_ALLOWED_ORIGINS", "http://127.0.0.1:8443,http://localhost:8443,http://localhost:5173,http://127.0.0.1:5173")
	enableDemo := strings.EqualFold(getEnv("SERVEROS_ENABLE_DEMO", "true"), "true")

	var origins []string
	for _, o := range strings.Split(originsRaw, ",") {
		if trimmed := strings.TrimSpace(o); trimmed != "" {
			origins = append(origins, trimmed)
		}
	}

	return Config{
		Addr:           addr,
		DataDir:        dataDir,
		MasterKey:      masterKey,
		AllowedOrigins: origins,
		EnableDemo:     enableDemo,
	}
}

func getEnv(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func loadDotEnv(path string) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		k = strings.TrimSpace(k)
		v = strings.Trim(strings.TrimSpace(v), `"'`)
		if k != "" && os.Getenv(k) == "" {
			_ = os.Setenv(k, v)
		}
	}
}
