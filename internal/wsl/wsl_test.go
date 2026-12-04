package wsl

import (
	"context"
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"
	"unicode/utf16"
)

func encodeUTF16LE(s string) []byte {
	u := utf16.Encode([]rune(s))
	buf := make([]byte, 2+len(u)*2)
	buf[0], buf[1] = 0xFF, 0xFE
	for i, v := range u {
		binary.LittleEndian.PutUint16(buf[2+i*2:], v)
	}
	return buf
}

func TestDecodeAndParseWSLList(t *testing.T) {
	sample := "  NAME            STATE           VERSION\r\n" +
		"* Ubuntu-24.04    Running         2\r\n" +
		"  kali-linux      Stopped         2\r\n" +
		"  Debian          Stopped         1\r\n"

	decoded := DecodeWSLOutput(encodeUTF16LE(sample))
	distros := ParseWSLList(decoded)
	if len(distros) != 3 {
		t.Fatalf("expected 3 distros, got %d: %+v", len(distros), distros)
	}
	if distros[0].Name != "Ubuntu-24.04" || !distros[0].IsDefault || distros[0].Version != 2 || distros[0].State != "Running" {
		t.Fatalf("unexpected first distro: %+v", distros[0])
	}
	if distros[2].Name != "Debian" || distros[2].Version != 1 || distros[2].State != "Stopped" {
		t.Fatalf("unexpected third distro: %+v", distros[2])
	}
}

func TestDistroValidationAndProfiles(t *testing.T) {
	if err := ValidateDistroName("Ubuntu-24.04"); err != nil {
		t.Fatalf("valid distro rejected: %v", err)
	}
	if err := ValidateDistroName("Ubuntu; rm -rf /"); err == nil {
		t.Fatalf("expected injection distro name to be rejected")
	}

	dir := t.TempDir()
	mgr := NewManager(dir)
	saved, err := mgr.SaveProfile(TerminalProfile{
		Name:       "Kali Dev",
		Kind:       "wsl",
		Distro:     "kali-linux",
		StartDir:   "/home/kali/projects",
		StartupCmd: "neofetch",
	})
	if err != nil || saved.ID == "" {
		t.Fatalf("SaveProfile failed: %v", err)
	}

	mgr2 := NewManager(dir)
	found := false
	for _, p := range mgr2.ListProfiles() {
		if p.ID == saved.ID && p.Distro == "kali-linux" {
			found = true
		}
	}
	if !found {
		t.Fatalf("profile did not persist across reload")
	}

	// Windows host filesystem browsing & read/write
	ctx := context.Background()
	testFile := filepath.Join(dir, "hello.txt")
	if err := mgr2.WriteFile(ctx, "", testFile, "wsl-host-ok"); err != nil {
		t.Fatalf("WriteFile host: %v", err)
	}
	got, err := mgr2.ReadFile(ctx, "", testFile)
	if err != nil || got != "wsl-host-ok" {
		t.Fatalf("ReadFile host: got=%q err=%v", got, err)
	}
	entries, _, err := mgr2.ListFiles(ctx, "", dir)
	if err != nil || len(entries) == 0 {
		t.Fatalf("ListFiles host: len=%d err=%v", len(entries), err)
	}
	if _, err := os.Stat(testFile); err != nil {
		t.Fatalf("Stat host file: %v", err)
	}
}
