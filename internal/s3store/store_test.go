package s3store

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"serveros/internal/security"
)

func TestS3StoreAndSigV4(t *testing.T) {
	dir := t.TempDir()
	vault, err := security.NewVault(dir, "")
	if err != nil {
		t.Fatalf("vault: %v", err)
	}
	store, err := NewStore(dir, vault, true)
	if err != nil {
		t.Fatalf("store: %v", err)
	}

	// ValidateKey traversal prevention
	if _, err := ValidateKey("../secret"); err == nil {
		t.Fatal("expected traversal key to fail")
	}

	// Upsert profile & verify secret redaction
	pub, err := store.Upsert(S3Profile{
		Name:            "minio-local",
		Provider:        "minio",
		Endpoint:        "http://127.0.0.1:9000",
		Region:          "us-east-1",
		Bucket:          "artifacts",
		AccessKeyID:     "minioadmin",
		SecretAccessKey: "super-secret-s3-key",
		UsePathStyle:    true,
	})
	if err != nil {
		t.Fatalf("upsert: %v", err)
	}
	if !pub.HasSecret {
		t.Fatal("expected HasSecret=true")
	}

	// Verify SigV4 request signing headers
	full, _ := store.Get(pub.ID)
	req, err := store.signedRequest(context.Background(), full, http.MethodGet, "hello.txt", nil, nil)
	if err != nil {
		t.Fatalf("signedRequest: %v", err)
	}
	auth := req.Header.Get("Authorization")
	if !strings.HasPrefix(auth, "AWS4-HMAC-SHA256 Credential=minioadmin/") {
		t.Fatalf("unexpected Authorization header: %s", auth)
	}
	if req.Header.Get("x-amz-date") == "" || req.Header.Get("x-amz-content-sha256") == "" {
		t.Fatal("missing x-amz-* headers")
	}
}
