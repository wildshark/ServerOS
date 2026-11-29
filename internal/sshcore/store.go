package sshcore

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"time"

	"serveros/internal/security"
)

// ProfileStore persists ServerProfiles encrypted at rest via security.Vault.
type ProfileStore struct {
	mu       sync.RWMutex
	filePath string
	vault    *security.Vault
	profiles map[string]ServerProfile
}

// NewProfileStore loads or initializes the encrypted server profile store.
func NewProfileStore(dataDir string, vault *security.Vault) (*ProfileStore, error) {
	if err := os.MkdirAll(dataDir, 0700); err != nil {
		return nil, err
	}
	s := &ProfileStore{
		filePath: filepath.Join(dataDir, "profiles.enc"),
		vault:    vault,
		profiles: make(map[string]ServerProfile),
	}
	if err := s.load(); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *ProfileStore) load() error {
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
	var list []ServerProfile
	if err := json.Unmarshal(plain, &list); err != nil {
		return err
	}
	for _, p := range list {
		s.profiles[p.ID] = p
	}
	return nil
}

func (s *ProfileStore) saveLocked() error {
	list := make([]ServerProfile, 0, len(s.profiles))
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

// List returns all saved profiles.
func (s *ProfileStore) List() []ServerProfile {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]ServerProfile, 0, len(s.profiles))
	for _, p := range s.profiles {
		out = append(out, p)
	}
	return out
}

// Get returns a profile by ID.
func (s *ProfileStore) Get(id string) (ServerProfile, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	p, ok := s.profiles[id]
	return p, ok
}

// Upsert creates or updates a server profile.
func (s *ProfileStore) Upsert(p ServerProfile) (ServerProfile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().UTC()
	if p.ID == "" {
		b := make([]byte, 8)
		_, _ = rand.Read(b)
		p.ID = "srv-" + hex.EncodeToString(b)
		p.CreatedAt = now
	} else if existing, ok := s.profiles[p.ID]; ok {
		p.CreatedAt = existing.CreatedAt
		if p.PrivateKey == "" {
			p.PrivateKey = existing.PrivateKey
		}
		if p.Passphrase == "" {
			p.Passphrase = existing.Passphrase
		}
		if p.Password == "" {
			p.Password = existing.Password
		}
		if p.TrustedFingerprint == "" {
			p.TrustedFingerprint = existing.TrustedFingerprint
		}
	} else {
		p.CreatedAt = now
	}
	if p.Port == 0 {
		p.Port = 22
	}
	p.UpdatedAt = now
	s.profiles[p.ID] = p
	if err := s.saveLocked(); err != nil {
		return ServerProfile{}, err
	}
	return p, nil
}

// Delete removes a profile by ID.
func (s *ProfileStore) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.profiles, id)
	return s.saveLocked()
}
