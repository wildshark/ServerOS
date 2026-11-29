package sshcore

import (
	"errors"
	"sync"
	"time"
)

// Manager coordinates saved server profiles and active SSH sessions.
type Manager struct {
	mu       sync.RWMutex
	store    *ProfileStore
	sessions map[string]Session
}

// NewManager initializes the Manager and optionally seeds a built-in Demo Server profile.
func NewManager(store *ProfileStore, enableDemo bool) *Manager {
	m := &Manager{
		store:    store,
		sessions: make(map[string]Session),
	}
	if enableDemo {
		if _, ok := store.Get("srv-demo-prod"); !ok {
			_, _ = store.Upsert(ServerProfile{
				ID:        "srv-demo-prod",
				Name:      "prod-eu-01 (Demo)",
				Host:      "10.24.0.14",
				Port:      22,
				Username:  "ubuntu",
				AuthType:  AuthDemo,
				CreatedAt: time.Now().UTC(),
				UpdatedAt: time.Now().UTC(),
			})
		}
	}
	return m
}

// ListProfiles returns all profiles with secrets redacted and live connection status.
func (m *Manager) ListProfiles() []PublicProfile {
	profiles := m.store.List()
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]PublicProfile, 0, len(profiles))
	for _, p := range profiles {
		_, connected := m.sessions[p.ID]
		out = append(out, p.Redact(connected))
	}
	return out
}

// SaveProfile persists a new or updated server profile.
func (m *Manager) SaveProfile(p ServerProfile) (PublicProfile, error) {
	saved, err := m.store.Upsert(p)
	if err != nil {
		return PublicProfile{}, err
	}
	m.mu.RLock()
	_, connected := m.sessions[saved.ID]
	m.mu.RUnlock()
	return saved.Redact(connected), nil
}

// DeleteProfile disconnects any active session and removes the profile.
func (m *Manager) DeleteProfile(id string) error {
	_ = m.Disconnect(id)
	return m.store.Delete(id)
}

// Connect establishes an SSH (or Demo) session for the given profile ID.
func (m *Manager) Connect(id string) (Session, error) {
	m.mu.RLock()
	if existing, ok := m.sessions[id]; ok {
		m.mu.RUnlock()
		return existing, nil
	}
	m.mu.RUnlock()

	prof, ok := m.store.Get(id)
	if !ok {
		return nil, errors.New("server profile not found")
	}

	var sess Session
	var err error
	if prof.AuthType == AuthDemo {
		sess = NewDemoSession(prof)
	} else {
		sess, err = DialSSH(prof)
		if err != nil {
			return nil, err
		}
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	m.sessions[id] = sess
	return sess, nil
}

// GetSession returns an active session or an error if not connected.
func (m *Manager) GetSession(id string) (Session, error) {
	m.mu.RLock()
	sess, ok := m.sessions[id]
	m.mu.RUnlock()
	if !ok {
		return nil, errors.New("server is not connected")
	}
	return sess, nil
}

// Disconnect closes an active session.
func (m *Manager) Disconnect(id string) error {
	m.mu.Lock()
	sess, ok := m.sessions[id]
	if ok {
		delete(m.sessions, id)
	}
	m.mu.Unlock()
	if ok && sess != nil {
		return sess.Close()
	}
	return nil
}

// CloseAll shuts down all active SSH sessions cleanly.
func (m *Manager) CloseAll() {
	m.mu.Lock()
	all := make([]Session, 0, len(m.sessions))
	for id, s := range m.sessions {
		all = append(all, s)
		delete(m.sessions, id)
	}
	m.mu.Unlock()
	for _, s := range all {
		_ = s.Close()
	}
}
