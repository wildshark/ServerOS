package sshcore

import (
	"context"
	"io"
	"net"
	"time"
)

// AuthType defines how Zuno authenticates over SSH.
type AuthType string

const (
	AuthKey      AuthType = "key"
	AuthPassword AuthType = "password"
	AuthDemo     AuthType = "demo"
)

// ServerProfile stores connection settings and encrypted credentials for a Linux server.
type ServerProfile struct {
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	Host       string   `json:"host"`
	Port       int      `json:"port"`
	Username   string   `json:"username"`
	AuthType   AuthType `json:"authType"`
	PrivateKey string   `json:"privateKey,omitempty"`
	Passphrase string   `json:"passphrase,omitempty"`
	Password   string   `json:"password,omitempty"`
	// TrustedFingerprint stores SHA256:... host key fingerprint once verified by the user.
	TrustedFingerprint string    `json:"trustedFingerprint,omitempty"`
	CreatedAt          time.Time `json:"createdAt"`
	UpdatedAt          time.Time `json:"updatedAt"`
}

// PublicProfile is a secret-free view safe to return over HTTP APIs.
type PublicProfile struct {
	ID                 string    `json:"id"`
	Name               string    `json:"name"`
	Host               string    `json:"host"`
	Port               int       `json:"port"`
	Username           string    `json:"username"`
	AuthType           AuthType  `json:"authType"`
	TrustedFingerprint string    `json:"trustedFingerprint,omitempty"`
	Connected          bool      `json:"connected"`
	CreatedAt          time.Time `json:"createdAt"`
	UpdatedAt          time.Time `json:"updatedAt"`
}

// Redact converts a ServerProfile into a PublicProfile without secrets.
func (p ServerProfile) Redact(connected bool) PublicProfile {
	return PublicProfile{
		ID:                 p.ID,
		Name:               p.Name,
		Host:               p.Host,
		Port:               p.Port,
		Username:           p.Username,
		AuthType:           p.AuthType,
		TrustedFingerprint: p.TrustedFingerprint,
		Connected:          connected,
		CreatedAt:          p.CreatedAt,
		UpdatedAt:          p.UpdatedAt,
	}
}

// ExecResult holds the output of a single SSH exec command.
type ExecResult struct {
	Stdout     string `json:"stdout"`
	Stderr     string `json:"stderr"`
	ExitCode   int    `json:"exitCode"`
	DurationMs int64  `json:"durationMs"`
}

// FileEntry represents a file or directory over SFTP.
type FileEntry struct {
	Name    string    `json:"name"`
	Path    string    `json:"path"`
	IsDir   bool      `json:"isDir"`
	Size    int64     `json:"size"`
	Mode    string    `json:"mode"`
	ModTime time.Time `json:"modTime"`
}

// PTYSession represents an interactive remote terminal session.
type PTYSession interface {
	Write(p []byte) (int, error)
	Read(p []byte) (int, error)
	Resize(cols, rows int) error
	Close() error
}

// Session abstracts a connected Linux server over plain SSH (or Demo mode).
type Session interface {
	ID() string
	Profile() PublicProfile
	IsDemo() bool
	Exec(ctx context.Context, cmd string) (ExecResult, error)
	StartPTY(cols, rows int) (PTYSession, error)
	SFTPList(path string) ([]FileEntry, error)
	SFTPStat(path string) (FileEntry, error)
	SFTPRead(path string) ([]byte, error)
	SFTPWrite(path string, data []byte) error
	SFTPUploadStream(path string, r io.Reader) (int64, error)
	SFTPDownloadStream(path string, w io.Writer) (int64, error)
	SFTPMkdir(path string) error
	SFTPRename(oldPath, newPath string) error
	SFTPRemove(path string) error
	DialTunnel(addr string) (net.Conn, error)
	Close() error
}
