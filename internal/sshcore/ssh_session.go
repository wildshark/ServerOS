package sshcore

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path"
	"path/filepath"
	"sort"
	"sync"
	"time"

	"github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/knownhosts"

	"zuno/internal/security"
)

// HostKeyUntrustedError is returned when a server's SSH host key is not yet trusted.
type HostKeyUntrustedError struct {
	Fingerprint string
	KeyType     string
}

func (e *HostKeyUntrustedError) Error() string {
	return fmt.Sprintf("untrusted SSH host key (%s): %s", e.KeyType, e.Fingerprint)
}

// SSHSession implements Session over a real OpenSSH connection.
type SSHSession struct {
	mu      sync.Mutex
	profile ServerProfile
	client  *ssh.Client
	sftpCli *sftp.Client
}

// DialSSH establishes a plain SSH + SFTP connection to a Linux server.
func DialSSH(profile ServerProfile) (*SSHSession, error) {
	var auths []ssh.AuthMethod
	switch profile.AuthType {
	case AuthKey:
		if profile.PrivateKey == "" {
			return nil, errors.New("private key is required for key authentication")
		}
		var signer ssh.Signer
		var err error
		if profile.Passphrase != "" {
			signer, err = ssh.ParsePrivateKeyWithPassphrase([]byte(profile.PrivateKey), []byte(profile.Passphrase))
		} else {
			signer, err = ssh.ParsePrivateKey([]byte(profile.PrivateKey))
		}
		if err != nil {
			return nil, fmt.Errorf("parse private key: %w", err)
		}
		auths = append(auths, ssh.PublicKeys(signer))
	case AuthPassword:
		if profile.Password == "" {
			return nil, errors.New("password is required for password authentication")
		}
		auths = append(auths, ssh.Password(profile.Password))
	default:
		return nil, fmt.Errorf("unsupported auth type: %s", profile.AuthType)
	}

	hostKeyCB := buildHostKeyCallback(profile.TrustedFingerprint)
	cfg := &ssh.ClientConfig{
		User:            profile.Username,
		Auth:            auths,
		HostKeyCallback: hostKeyCB,
		Timeout:         12 * time.Second,
	}

	port := profile.Port
	if port == 0 {
		port = 22
	}
	addr := net.JoinHostPort(profile.Host, fmt.Sprintf("%d", port))
	client, err := ssh.Dial("tcp", addr, cfg)
	if err != nil {
		return nil, err
	}

	sftpCli, err := sftp.NewClient(client)
	if err != nil {
		_ = client.Close()
		return nil, fmt.Errorf("start sftp subsystem: %w", err)
	}

	return &SSHSession{
		profile: profile,
		client:  client,
		sftpCli: sftpCli,
	}, nil
}

func buildHostKeyCallback(trustedFP string) ssh.HostKeyCallback {
	var khCallback ssh.HostKeyCallback
	if home, err := os.UserHomeDir(); err == nil {
		khPath := filepath.Join(home, ".ssh", "known_hosts")
		if _, statErr := os.Stat(khPath); statErr == nil {
			if cb, err := knownhosts.New(khPath); err == nil {
				khCallback = cb
			}
		}
	}

	return func(hostname string, remote net.Addr, key ssh.PublicKey) error {
		fp := ssh.FingerprintSHA256(key)
		if trustedFP != "" {
			if fp == trustedFP {
				return nil
			}
			return fmt.Errorf("host key mismatch: expected %s, got %s", trustedFP, fp)
		}
		if khCallback != nil {
			if err := khCallback(hostname, remote, key); err == nil {
				return nil
			}
		}
		return &HostKeyUntrustedError{
			Fingerprint: fp,
			KeyType:     key.Type(),
		}
	}
}

func (s *SSHSession) ID() string             { return s.profile.ID }
func (s *SSHSession) Profile() PublicProfile { return s.profile.Redact(true) }
func (s *SSHSession) IsDemo() bool           { return false }

func (s *SSHSession) Exec(ctx context.Context, cmd string) (ExecResult, error) {
	start := time.Now()
	sess, err := s.client.NewSession()
	if err != nil {
		return ExecResult{}, err
	}
	defer sess.Close()

	var stdout, stderr bytes.Buffer
	sess.Stdout = &stdout
	sess.Stderr = &stderr

	done := make(chan error, 1)
	go func() {
		done <- sess.Run(cmd)
	}()

	var runErr error
	select {
	case <-ctx.Done():
		_ = sess.Signal(ssh.SIGKILL)
		return ExecResult{
			Stdout:     stdout.String(),
			Stderr:     stderr.String(),
			ExitCode:   124,
			DurationMs: time.Since(start).Milliseconds(),
		}, ctx.Err()
	case runErr = <-done:
	}

	exitCode := 0
	if runErr != nil {
		var exitErr *ssh.ExitError
		if errors.As(runErr, &exitErr) {
			exitCode = exitErr.ExitStatus()
		} else {
			return ExecResult{
				Stdout:     stdout.String(),
				Stderr:     stderr.String(),
				ExitCode:   1,
				DurationMs: time.Since(start).Milliseconds(),
			}, runErr
		}
	}

	return ExecResult{
		Stdout:     stdout.String(),
		Stderr:     stderr.String(),
		ExitCode:   exitCode,
		DurationMs: time.Since(start).Milliseconds(),
	}, nil
}

type sshPTY struct {
	sess   *ssh.Session
	stdin  io.WriteCloser
	stdout io.Reader
}

func (p *sshPTY) Write(b []byte) (int, error) { return p.stdin.Write(b) }
func (p *sshPTY) Read(b []byte) (int, error)  { return p.stdout.Read(b) }
func (p *sshPTY) Resize(cols, rows int) error { return p.sess.WindowChange(rows, cols) }
func (p *sshPTY) Close() error {
	_ = p.stdin.Close()
	return p.sess.Close()
}

func (s *SSHSession) StartPTY(cols, rows int) (PTYSession, error) {
	sess, err := s.client.NewSession()
	if err != nil {
		return nil, err
	}
	modes := ssh.TerminalModes{
		ssh.ECHO:          1,
		ssh.TTY_OP_ISPEED: 14400,
		ssh.TTY_OP_OSPEED: 14400,
	}
	if err := sess.RequestPty("xterm-256color", rows, cols, modes); err != nil {
		_ = sess.Close()
		return nil, err
	}
	stdin, err := sess.StdinPipe()
	if err != nil {
		_ = sess.Close()
		return nil, err
	}
	stdout, err := sess.StdoutPipe()
	if err != nil {
		_ = sess.Close()
		return nil, err
	}
	sess.Stderr = sess.Stdout
	if err := sess.Shell(); err != nil {
		_ = sess.Close()
		return nil, err
	}
	return &sshPTY{sess: sess, stdin: stdin, stdout: stdout}, nil
}

func (s *SSHSession) SFTPList(p string) ([]FileEntry, error) {
	clean, err := security.ValidatePOSIXPath(p)
	if err != nil {
		return nil, err
	}
	infos, err := s.sftpCli.ReadDir(clean)
	if err != nil {
		return nil, err
	}
	entries := make([]FileEntry, 0, len(infos))
	for _, info := range infos {
		entries = append(entries, FileEntry{
			Name:    info.Name(),
			Path:    path.Join(clean, info.Name()),
			IsDir:   info.IsDir(),
			Size:    info.Size(),
			Mode:    info.Mode().String(),
			ModTime: info.ModTime(),
		})
	}
	sort.Slice(entries, func(i, j int) bool {
		if entries[i].IsDir != entries[j].IsDir {
			return entries[i].IsDir
		}
		return entries[i].Name < entries[j].Name
	})
	return entries, nil
}

func (s *SSHSession) SFTPStat(p string) (FileEntry, error) {
	clean, err := security.ValidatePOSIXPath(p)
	if err != nil {
		return FileEntry{}, err
	}
	info, err := s.sftpCli.Stat(clean)
	if err != nil {
		return FileEntry{}, err
	}
	return FileEntry{
		Name:    info.Name(),
		Path:    clean,
		IsDir:   info.IsDir(),
		Size:    info.Size(),
		Mode:    info.Mode().String(),
		ModTime: info.ModTime(),
	}, nil
}

func (s *SSHSession) SFTPRead(p string) ([]byte, error) {
	clean, err := security.ValidatePOSIXPath(p)
	if err != nil {
		return nil, err
	}
	f, err := s.sftpCli.Open(clean)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	const maxRead = 5 * 1024 * 1024
	return io.ReadAll(io.LimitReader(f, maxRead))
}

func (s *SSHSession) SFTPWrite(p string, data []byte) error {
	clean, err := security.ValidatePOSIXPath(p)
	if err != nil {
		return err
	}
	if dir := path.Dir(clean); dir != "/" && dir != "." {
		_ = s.sftpCli.MkdirAll(dir)
	}
	f, err := s.sftpCli.Create(clean)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = f.Write(data)
	return err
}

func (s *SSHSession) SFTPUploadStream(p string, r io.Reader) (int64, error) {
	clean, err := security.ValidatePOSIXPath(p)
	if err != nil {
		return 0, err
	}
	if dir := path.Dir(clean); dir != "/" && dir != "." {
		if err := s.sftpCli.MkdirAll(dir); err != nil {
			return 0, err
		}
	}
	f, err := s.sftpCli.Create(clean)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	buf := make([]byte, 256*1024)
	return io.CopyBuffer(f, r, buf)
}

func (s *SSHSession) SFTPDownloadStream(p string, w io.Writer) (int64, error) {
	clean, err := security.ValidatePOSIXPath(p)
	if err != nil {
		return 0, err
	}
	f, err := s.sftpCli.Open(clean)
	if err != nil {
		return 0, err
	}
	defer f.Close()
	buf := make([]byte, 256*1024)
	return io.CopyBuffer(w, f, buf)
}

func (s *SSHSession) SFTPMkdir(p string) error {
	clean, err := security.ValidatePOSIXPath(p)
	if err != nil {
		return err
	}
	return s.sftpCli.MkdirAll(clean)
}

func (s *SSHSession) SFTPRename(oldPath, newPath string) error {
	cleanOld, err := security.ValidatePOSIXPath(oldPath)
	if err != nil {
		return err
	}
	cleanNew, err := security.ValidatePOSIXPath(newPath)
	if err != nil {
		return err
	}
	if cleanOld == "/" || cleanNew == "/" {
		return errors.New("refusing to rename root directory")
	}
	if dir := path.Dir(cleanNew); dir != "/" && dir != "." {
		if err := s.sftpCli.MkdirAll(dir); err != nil {
			return err
		}
	}
	if err := s.sftpCli.PosixRename(cleanOld, cleanNew); err != nil {
		return s.sftpCli.Rename(cleanOld, cleanNew)
	}
	return nil
}

func (s *SSHSession) SFTPRemove(p string) error {
	clean, err := security.ValidatePOSIXPath(p)
	if err != nil {
		return err
	}
	if clean == "/" {
		return errors.New("refusing to remove root directory")
	}
	return s.sftpCli.RemoveAll(clean)
}

func (s *SSHSession) DialTunnel(addr string) (net.Conn, error) {
	return s.client.Dial("tcp", addr)
}

func (s *SSHSession) Close() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.sftpCli != nil {
		_ = s.sftpCli.Close()
	}
	if s.client != nil {
		return s.client.Close()
	}
	return nil
}
