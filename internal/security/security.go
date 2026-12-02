package security

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

var (
	identRe = regexp.MustCompile(`^[a-zA-Z0-9._/@:+-]{1,128}$`)
)

// ShellQuote wraps s in POSIX single quotes, escaping embedded single quotes.
func ShellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

// ValidateIdentifier ensures s is a safe service, container, package, or git identifier.
func ValidateIdentifier(s string) bool {
	if !identRe.MatchString(s) {
		return false
	}
	if strings.HasPrefix(s, "-") || strings.Contains(s, "..") {
		return false
	}
	return true
}

// ValidatePOSIXPath cleans a POSIX path and rejects NUL bytes.
func ValidatePOSIXPath(p string) (string, error) {
	if p == "" {
		return "/", nil
	}
	if strings.ContainsRune(p, '\x00') {
		return "", errors.New("invalid NUL byte in path")
	}
	cleaned := path.Clean(p)
	if !strings.HasPrefix(cleaned, "/") {
		return "", errors.New("path must be absolute")
	}
	return cleaned, nil
}

// ValidateLoopbackTarget ensures the browser proxy only dials loopback targets over the SSH tunnel.
func ValidateLoopbackTarget(rawURL string) (*url.URL, string, error) {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return nil, "", fmt.Errorf("invalid URL: %w", err)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return nil, "", errors.New("only http and https schemes are allowed")
	}
	host := strings.ToLower(u.Hostname())
	if host != "127.0.0.1" && host != "localhost" && host != "::1" {
		return nil, "", errors.New("browser tunnel only permits loopback hosts (127.0.0.1 or localhost)")
	}
	portStr := u.Port()
	if portStr == "" {
		if u.Scheme == "https" {
			portStr = "443"
		} else {
			portStr = "80"
		}
	}
	port, err := strconv.Atoi(portStr)
	if err != nil || port < 1 || port > 65535 {
		return nil, "", errors.New("invalid port")
	}
	dialHost := "127.0.0.1"
	if host == "::1" {
		dialHost = "[::1]"
	}
	return u, fmt.Sprintf("%s:%d", dialHost, port), nil
}

// ValidateInternetURL normalizes and validates an internet URL or search query for the Chromium browser.
// Only http and https schemes are permitted.
func ValidateInternetURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", errors.New("URL cannot be empty")
	}
	for _, r := range trimmed {
		if r < 0x20 || r == 0x7f {
			return "", errors.New("URL contains invalid control characters")
		}
	}

	candidate := trimmed
	if !strings.Contains(candidate, "://") {
		lower := strings.ToLower(candidate)
		for _, blocked := range []string{"javascript:", "data:", "vbscript:", "file:", "chrome:", "about:"} {
			if strings.HasPrefix(lower, blocked) {
				return "", errors.New("only http and https URLs are allowed")
			}
		}
		if strings.ContainsAny(candidate, " \t") || (!strings.Contains(candidate, ".") && !strings.HasPrefix(lower, "localhost")) {
			return "https://duckduckgo.com/?q=" + url.QueryEscape(candidate), nil
		}
		if strings.HasPrefix(lower, "localhost") || strings.HasPrefix(lower, "127.0.0.1") {
			candidate = "http://" + candidate
		} else {
			candidate = "https://" + candidate
		}
	}

	u, err := url.Parse(candidate)
	if err != nil {
		return "", fmt.Errorf("invalid URL: %w", err)
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return "", errors.New("only http and https URLs are allowed")
	}
	if u.Hostname() == "" {
		return "", errors.New("URL host is required")
	}
	return u.String(), nil
}

// Vault provides AES-256-GCM encryption for locally stored SSH credentials.
type Vault struct {
	key []byte
}

// NewVault initializes an AES-256-GCM vault using masterKey or a persisted local key file.
func NewVault(dataDir, masterKey string) (*Vault, error) {
	if masterKey != "" {
		key, err := decodeKey(masterKey)
		if err != nil {
			return nil, err
		}
		return &Vault{key: key}, nil
	}

	if err := os.MkdirAll(dataDir, 0700); err != nil {
		return nil, fmt.Errorf("create data dir: %w", err)
	}
	keyPath := filepath.Join(dataDir, "master.key")
	if raw, err := os.ReadFile(keyPath); err == nil {
		key, err := decodeKey(strings.TrimSpace(string(raw)))
		if err == nil {
			return &Vault{key: key}, nil
		}
	}

	key := make([]byte, 32)
	if _, err := io.ReadFull(rand.Reader, key); err != nil {
		return nil, fmt.Errorf("generate master key: %w", err)
	}
	if err := os.WriteFile(keyPath, []byte(hex.EncodeToString(key)), 0600); err != nil {
		return nil, fmt.Errorf("persist master key: %w", err)
	}
	return &Vault{key: key}, nil
}

func decodeKey(s string) ([]byte, error) {
	if b, err := hex.DecodeString(s); err == nil && len(b) == 32 {
		return b, nil
	}
	if b, err := base64.StdEncoding.DecodeString(s); err == nil && len(b) == 32 {
		return b, nil
	}
	sum := sha256.Sum256([]byte(s))
	return sum[:], nil
}

// Encrypt encrypts plaintext with AES-256-GCM and returns base64(nonce || ciphertext).
func (v *Vault) Encrypt(plaintext []byte) (string, error) {
	block, err := aes.NewCipher(v.key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	sealed := gcm.Seal(nonce, nonce, plaintext, nil)
	return base64.StdEncoding.EncodeToString(sealed), nil
}

// Decrypt decrypts base64(nonce || ciphertext) produced by Encrypt.
func (v *Vault) Decrypt(encoded string) ([]byte, error) {
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(v.key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	if len(raw) < gcm.NonceSize() {
		return nil, errors.New("ciphertext too short")
	}
	nonce, ciphertext := raw[:gcm.NonceSize()], raw[gcm.NonceSize():]
	return gcm.Open(nil, nonce, ciphertext, nil)
}

// SecurityHeadersMiddleware attaches baseline HTTP hardening headers.
func SecurityHeadersMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "SAMEORIGIN")
		w.Header().Set("Referrer-Policy", "no-referrer")
		next.ServeHTTP(w, r)
	})
}

// IsOriginAllowed checks whether an Origin header is permitted.
func IsOriginAllowed(origin string, allowed []string) bool {
	if origin == "" {
		return true
	}
	for _, a := range allowed {
		if strings.EqualFold(origin, a) {
			return true
		}
	}
	return false
}
