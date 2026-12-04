package s3store

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"zuno/internal/security"
)

// S3Profile stores connection settings and encrypted credentials for an S3-compatible bucket.
type S3Profile struct {
	ID              string    `json:"id"`
	Name            string    `json:"name"`
	Provider        string    `json:"provider"` // aws | minio | r2 | spaces | custom | demo
	Endpoint        string    `json:"endpoint"`
	Region          string    `json:"region"`
	Bucket          string    `json:"bucket"`
	AccessKeyID     string    `json:"accessKeyId"`
	SecretAccessKey string    `json:"secretAccessKey,omitempty"`
	UsePathStyle    bool      `json:"usePathStyle"`
	CreatedAt       time.Time `json:"createdAt"`
	UpdatedAt       time.Time `json:"updatedAt"`
}

// PublicS3Profile is a secret-free view safe to return over HTTP APIs.
type PublicS3Profile struct {
	ID           string    `json:"id"`
	Name         string    `json:"name"`
	Provider     string    `json:"provider"`
	Endpoint     string    `json:"endpoint"`
	Region       string    `json:"region"`
	Bucket       string    `json:"bucket"`
	AccessKeyID  string    `json:"accessKeyId"`
	HasSecret    bool      `json:"hasSecret"`
	UsePathStyle bool      `json:"usePathStyle"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

// Redact removes SecretAccessKey before returning to clients.
func (p S3Profile) Redact() PublicS3Profile {
	return PublicS3Profile{
		ID:           p.ID,
		Name:         p.Name,
		Provider:     p.Provider,
		Endpoint:     p.Endpoint,
		Region:       p.Region,
		Bucket:       p.Bucket,
		AccessKeyID:  p.AccessKeyID,
		HasSecret:    p.SecretAccessKey != "" || p.Provider == "demo",
		UsePathStyle: p.UsePathStyle,
		CreatedAt:    p.CreatedAt,
		UpdatedAt:    p.UpdatedAt,
	}
}

// S3Object represents a prefix (folder) or object in an S3 bucket.
type S3Object struct {
	Key          string    `json:"key"`
	Name         string    `json:"name"`
	IsDir        bool      `json:"isDir"`
	Size         int64     `json:"size"`
	ETag         string    `json:"etag,omitempty"`
	LastModified time.Time `json:"lastModified,omitempty"`
}

// Store persists S3Profiles encrypted at rest via security.Vault and provides a Demo S3 bucket.
type Store struct {
	mu          sync.RWMutex
	filePath    string
	vault       *security.Vault
	transport   http.RoundTripper
	profiles    map[string]S3Profile
	demoObjects map[string][]byte
}

// SetTransport configures a custom http.RoundTripper (such as the outgoing traffic monitor).
func (s *Store) SetTransport(rt http.RoundTripper) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.transport = rt
}

func (s *Store) client(timeout time.Duration) *http.Client {
	s.mu.RLock()
	rt := s.transport
	s.mu.RUnlock()
	return &http.Client{Timeout: timeout, Transport: rt}
}

// NewStore loads or initializes the encrypted S3 profile store.
func NewStore(dataDir string, vault *security.Vault, enableDemo bool) (*Store, error) {
	if err := os.MkdirAll(dataDir, 0700); err != nil {
		return nil, err
	}
	s := &Store{
		filePath: filepath.Join(dataDir, "s3_profiles.enc"),
		vault:    vault,
		profiles: make(map[string]S3Profile),
		demoObjects: map[string][]byte{
			"backups/pg_dump_2026-11-29.sql": []byte("-- PostgreSQL 16 backup\nCREATE TABLE healthcheck (id serial PRIMARY KEY, ok boolean);\n"),
			"configs/nginx.conf":             []byte("worker_processes auto;\nevents { worker_connections 1024; }\n"),
			"logs/access-archive.json":       []byte("{\"status\":200,\"path\":\"/healthz\",\"latencyMs\":4}\n"),
		},
	}
	if err := s.load(); err != nil {
		return nil, err
	}
	if enableDemo {
		if _, ok := s.profiles["s3-demo-backups"]; !ok {
			now := time.Now().UTC()
			s.profiles["s3-demo-backups"] = S3Profile{
				ID:           "s3-demo-backups",
				Name:         "prod-backups (Demo S3)",
				Provider:     "demo",
				Endpoint:     "https://s3.demo.internal",
				Region:       "eu-central-1",
				Bucket:       "zuno-prod-backups",
				AccessKeyID:  "AKIA_DEMO_READWRITE",
				UsePathStyle: true,
				CreatedAt:    now,
				UpdatedAt:    now,
			}
			_ = s.saveLocked()
		}
	}
	return s, nil
}

func (s *Store) load() error {
	raw, err := os.ReadFile(s.filePath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	if len(raw) == 0 {
		return nil
	}
	plain, err := s.vault.Decrypt(string(raw))
	if err != nil {
		return err
	}
	var list []S3Profile
	if err := json.Unmarshal(plain, &list); err != nil {
		return err
	}
	for _, p := range list {
		s.profiles[p.ID] = p
	}
	return nil
}

func (s *Store) saveLocked() error {
	list := make([]S3Profile, 0, len(s.profiles))
	for _, p := range s.profiles {
		list = append(list, p)
	}
	plain, err := json.Marshal(list)
	if err != nil {
		return err
	}
	enc, err := s.vault.Encrypt(plain)
	if err != nil {
		return err
	}
	return os.WriteFile(s.filePath, []byte(enc), 0600)
}

// List returns all S3 profiles with secrets redacted.
func (s *Store) List() []PublicS3Profile {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]PublicS3Profile, 0, len(s.profiles))
	for _, p := range s.profiles {
		out = append(out, p.Redact())
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

// Get returns a full S3Profile by ID.
func (s *Store) Get(id string) (S3Profile, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	p, ok := s.profiles[id]
	return p, ok
}

// Upsert validates and persists an S3Profile.
func (s *Store) Upsert(p S3Profile) (PublicS3Profile, error) {
	if strings.TrimSpace(p.Name) == "" || strings.TrimSpace(p.Bucket) == "" {
		return PublicS3Profile{}, errors.New("name and bucket are required")
	}
	if p.Provider != "demo" {
		u, err := url.Parse(strings.TrimSpace(p.Endpoint))
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			return PublicS3Profile{}, errors.New("endpoint must be a valid http or https URL")
		}
		p.Endpoint = strings.TrimRight(u.String(), "/")
	}
	if strings.TrimSpace(p.Region) == "" {
		p.Region = "us-east-1"
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().UTC()
	if p.ID == "" {
		b := make([]byte, 8)
		_, _ = rand.Read(b)
		p.ID = "s3-" + hex.EncodeToString(b)
		p.CreatedAt = now
	} else if existing, ok := s.profiles[p.ID]; ok {
		p.CreatedAt = existing.CreatedAt
		if p.SecretAccessKey == "" {
			p.SecretAccessKey = existing.SecretAccessKey
		}
	} else {
		p.CreatedAt = now
	}
	p.UpdatedAt = now
	s.profiles[p.ID] = p
	if err := s.saveLocked(); err != nil {
		return PublicS3Profile{}, err
	}
	return p.Redact(), nil
}

// Delete removes an S3 profile.
func (s *Store) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.profiles, id)
	return s.saveLocked()
}

// ValidateKey ensures an S3 object key has no NUL bytes or traversal segments.
func ValidateKey(key string) (string, error) {
	if strings.ContainsRune(key, '\x00') || strings.Contains(key, "..") {
		return "", errors.New("invalid S3 object key")
	}
	return strings.TrimLeft(key, "/"), nil
}

// TestConnection verifies bucket access via ListObjectsV2 (max-keys=1).
func (s *Store) TestConnection(ctx context.Context, id string) error {
	p, ok := s.Get(id)
	if !ok {
		return errors.New("S3 profile not found")
	}
	if p.Provider == "demo" {
		return nil
	}
	_, err := s.listRemoteObjects(ctx, p, "", 1)
	return err
}

// ListObjects lists folders and objects under prefix.
func (s *Store) ListObjects(ctx context.Context, id, prefix string) ([]S3Object, error) {
	p, ok := s.Get(id)
	if !ok {
		return nil, errors.New("S3 profile not found")
	}
	cleanPrefix, err := ValidateKey(prefix)
	if err != nil {
		return nil, err
	}
	if p.Provider == "demo" {
		return s.listDemoObjects(cleanPrefix), nil
	}
	return s.listRemoteObjects(ctx, p, cleanPrefix, 200)
}

func (s *Store) listDemoObjects(prefix string) []S3Object {
	s.mu.RLock()
	defer s.mu.RUnlock()
	seenDirs := map[string]bool{}
	var out []S3Object
	now := time.Now().UTC()
	for k, data := range s.demoObjects {
		if !strings.HasPrefix(k, prefix) {
			continue
		}
		rest := strings.TrimPrefix(k, prefix)
		if idx := strings.Index(rest, "/"); idx >= 0 {
			dirName := rest[:idx]
			dirKey := prefix + dirName + "/"
			if !seenDirs[dirKey] {
				seenDirs[dirKey] = true
				out = append(out, S3Object{Key: dirKey, Name: dirName, IsDir: true})
			}
			continue
		}
		if rest != "" {
			out = append(out, S3Object{
				Key:          k,
				Name:         rest,
				IsDir:        false,
				Size:         int64(len(data)),
				LastModified: now,
			})
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].IsDir != out[j].IsDir {
			return out[i].IsDir
		}
		return out[i].Name < out[j].Name
	})
	return out
}

// GetObject reads an object's bytes.
func (s *Store) GetObject(ctx context.Context, id, key string) ([]byte, error) {
	p, ok := s.Get(id)
	if !ok {
		return nil, errors.New("S3 profile not found")
	}
	cleanKey, err := ValidateKey(key)
	if err != nil || cleanKey == "" {
		return nil, errors.New("invalid object key")
	}
	if p.Provider == "demo" {
		s.mu.RLock()
		defer s.mu.RUnlock()
		b, exists := s.demoObjects[cleanKey]
		if !exists {
			return nil, errors.New("object not found")
		}
		return append([]byte(nil), b...), nil
	}
	req, err := s.signedRequest(ctx, p, http.MethodGet, cleanKey, nil, nil)
	if err != nil {
		return nil, err
	}
	resp, err := s.client(20 * time.Second).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return nil, fmt.Errorf("S3 GET %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return io.ReadAll(io.LimitReader(resp.Body, 5<<20))
}

// PutObject uploads or overwrites an object.
func (s *Store) PutObject(ctx context.Context, id, key string, data []byte) error {
	p, ok := s.Get(id)
	if !ok {
		return errors.New("S3 profile not found")
	}
	cleanKey, err := ValidateKey(key)
	if err != nil || cleanKey == "" {
		return errors.New("invalid object key")
	}
	if p.Provider == "demo" {
		s.mu.Lock()
		defer s.mu.Unlock()
		s.demoObjects[cleanKey] = append([]byte(nil), data...)
		return nil
	}
	req, err := s.signedRequest(ctx, p, http.MethodPut, cleanKey, nil, data)
	if err != nil {
		return err
	}
	resp, err := s.client(30 * time.Second).Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return fmt.Errorf("S3 PUT %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return nil
}

// DeleteObject removes an object from the bucket.
func (s *Store) DeleteObject(ctx context.Context, id, key string) error {
	p, ok := s.Get(id)
	if !ok {
		return errors.New("S3 profile not found")
	}
	cleanKey, err := ValidateKey(key)
	if err != nil || cleanKey == "" {
		return errors.New("invalid object key")
	}
	if p.Provider == "demo" {
		s.mu.Lock()
		defer s.mu.Unlock()
		delete(s.demoObjects, cleanKey)
		return nil
	}
	req, err := s.signedRequest(ctx, p, http.MethodDelete, cleanKey, nil, nil)
	if err != nil {
		return err
	}
	resp, err := s.client(15 * time.Second).Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return fmt.Errorf("S3 DELETE %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	return nil
}

type listBucketResult struct {
	CommonPrefixes []struct {
		Prefix string `xml:"Prefix"`
	} `xml:"CommonPrefixes"`
	Contents []struct {
		Key          string `xml:"Key"`
		Size         int64  `xml:"Size"`
		ETag         string `xml:"ETag"`
		LastModified string `xml:"LastModified"`
	} `xml:"Contents"`
}

func (s *Store) listRemoteObjects(ctx context.Context, p S3Profile, prefix string, maxKeys int) ([]S3Object, error) {
	q := url.Values{}
	q.Set("list-type", "2")
	q.Set("delimiter", "/")
	q.Set("max-keys", fmt.Sprintf("%d", maxKeys))
	if prefix != "" {
		q.Set("prefix", prefix)
	}
	req, err := s.signedRequest(ctx, p, http.MethodGet, "", q, nil)
	if err != nil {
		return nil, err
	}
	resp, err := s.client(15 * time.Second).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
		return nil, fmt.Errorf("S3 LIST %d: %s", resp.StatusCode, strings.TrimSpace(string(body)))
	}
	var parsed listBucketResult
	if err := xml.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return nil, err
	}
	var out []S3Object
	for _, cp := range parsed.CommonPrefixes {
		name := strings.TrimSuffix(strings.TrimPrefix(cp.Prefix, prefix), "/")
		out = append(out, S3Object{Key: cp.Prefix, Name: name, IsDir: true})
	}
	for _, c := range parsed.Contents {
		if c.Key == prefix {
			continue
		}
		lm, _ := time.Parse(time.RFC3339, c.LastModified)
		out = append(out, S3Object{
			Key:          c.Key,
			Name:         strings.TrimPrefix(c.Key, prefix),
			IsDir:        false,
			Size:         c.Size,
			ETag:         strings.Trim(c.ETag, `"`),
			LastModified: lm,
		})
	}
	return out, nil
}

// signedRequest builds an AWS Signature Version 4 signed HTTP request.
func (s *Store) signedRequest(ctx context.Context, p S3Profile, method, key string, query url.Values, payload []byte) (*http.Request, error) {
	base, err := url.Parse(p.Endpoint)
	if err != nil {
		return nil, err
	}
	targetHost := base.Host
	reqPath := "/" + p.Bucket
	if !p.UsePathStyle {
		targetHost = p.Bucket + "." + base.Host
		reqPath = ""
	}
	if key != "" {
		reqPath += "/" + strings.TrimLeft(key, "/")
	} else if reqPath == "" {
		reqPath = "/"
	}
	u := &url.URL{
		Scheme:   base.Scheme,
		Host:     targetHost,
		Path:     reqPath,
		RawQuery: query.Encode(),
	}

	var bodyReader io.Reader
	if payload != nil {
		bodyReader = bytes.NewReader(payload)
	}
	req, err := http.NewRequestWithContext(ctx, method, u.String(), bodyReader)
	if err != nil {
		return nil, err
	}

	now := time.Now().UTC()
	amzDate := now.Format("20060102T150405Z")
	dateStamp := now.Format("20060102")
	payloadHash := sha256Hex(payload)

	req.Header.Set("Host", targetHost)
	req.Header.Set("x-amz-date", amzDate)
	req.Header.Set("x-amz-content-sha256", payloadHash)

	canonicalHeaders := fmt.Sprintf("host:%s\nx-amz-content-sha256:%s\nx-amz-date:%s\n", targetHost, payloadHash, amzDate)
	signedHeaders := "host;x-amz-content-sha256;x-amz-date"
	canonicalRequest := strings.Join([]string{
		method,
		u.EscapedPath(),
		u.RawQuery,
		canonicalHeaders,
		signedHeaders,
		payloadHash,
	}, "\n")

	scope := fmt.Sprintf("%s/%s/s3/aws4_request", dateStamp, p.Region)
	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		amzDate,
		scope,
		sha256Hex([]byte(canonicalRequest)),
	}, "\n")

	kDate := hmacSHA256([]byte("AWS4"+p.SecretAccessKey), dateStamp)
	kRegion := hmacSHA256(kDate, p.Region)
	kService := hmacSHA256(kRegion, "s3")
	kSigning := hmacSHA256(kService, "aws4_request")
	sig := hex.EncodeToString(hmacSHA256(kSigning, stringToSign))

	auth := fmt.Sprintf("AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
		p.AccessKeyID, scope, signedHeaders, sig)
	req.Header.Set("Authorization", auth)
	return req, nil
}

func sha256Hex(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func hmacSHA256(key []byte, data string) []byte {
	mac := hmac.New(sha256.New, key)
	_, _ = mac.Write([]byte(data))
	return mac.Sum(nil)
}
