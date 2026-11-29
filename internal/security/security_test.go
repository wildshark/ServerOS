package security

import (
	"testing"
)

func TestShellQuote(t *testing.T) {
	got := ShellQuote("nginx; rm -rf / 'test'")
	want := `'nginx; rm -rf / '\''test'\'''`
	if got != want {
		t.Fatalf("ShellQuote mismatch: got %s, want %s", got, want)
	}
}

func TestValidateIdentifier(t *testing.T) {
	valid := []string{"nginx.service", "acme-api", "postgresql@16", "user/repo"}
	for _, v := range valid {
		if !ValidateIdentifier(v) {
			t.Errorf("expected valid identifier: %s", v)
		}
	}
	invalid := []string{"", "nginx; id", "$(whoami)", "../etc/passwd", "-rf", "a\nb"}
	for _, v := range invalid {
		if ValidateIdentifier(v) {
			t.Errorf("expected invalid identifier to be rejected: %q", v)
		}
	}
}

func TestValidateLoopbackTarget(t *testing.T) {
	if _, addr, err := ValidateLoopbackTarget("http://127.0.0.1:8080/health"); err != nil || addr != "127.0.0.1:8080" {
		t.Fatalf("expected valid loopback target, got addr=%s err=%v", addr, err)
	}
	ssrfTargets := []string{
		"http://169.254.169.254/latest/meta-data",
		"http://10.0.0.5:8080/",
		"https://example.com/",
		"file:///etc/passwd",
		"http://127.0.0.1:99999/",
	}
	for _, target := range ssrfTargets {
		if _, _, err := ValidateLoopbackTarget(target); err == nil {
			t.Errorf("expected SSRF/invalid target to be rejected: %s", target)
		}
	}
}

func TestVaultRoundTrip(t *testing.T) {
	dir := t.TempDir()
	v, err := NewVault(dir, "")
	if err != nil {
		t.Fatalf("NewVault failed: %v", err)
	}
	secret := []byte("super-secret-ssh-private-key")
	enc, err := v.Encrypt(secret)
	if err != nil {
		t.Fatalf("Encrypt failed: %v", err)
	}
	if enc == string(secret) {
		t.Fatal("ciphertext must not equal plaintext")
	}
	dec, err := v.Decrypt(enc)
	if err != nil {
		t.Fatalf("Decrypt failed: %v", err)
	}
	if string(dec) != string(secret) {
		t.Fatalf("Decrypt mismatch: got %s", dec)
	}
}
