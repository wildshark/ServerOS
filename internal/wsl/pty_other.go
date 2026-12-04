//go:build !windows

package wsl

import (
	"errors"
	"io"
	"os/exec"
	"strings"
)

// LocalPTY abstracts a running interactive local shell.
type LocalPTY interface {
	io.ReadWriteCloser
	Resize(cols, rows int) error
}

type pipePTY struct {
	cmd   *exec.Cmd
	stdin io.WriteCloser
	out   io.ReadCloser
}

func (p *pipePTY) Read(b []byte) (int, error)  { return p.out.Read(b) }
func (p *pipePTY) Write(b []byte) (int, error) { return p.stdin.Write(b) }
func (p *pipePTY) Resize(_, _ int) error       { return nil }
func (p *pipePTY) Close() error {
	_ = p.stdin.Close()
	_ = p.out.Close()
	if p.cmd.Process != nil {
		_ = p.cmd.Process.Kill()
	}
	return nil
}

// StartLocalPTY launches a local shell via standard pipes on non-Windows hosts.
func StartLocalPTY(commandLine, workDir string, env []string, _, _ int) (LocalPTY, error) {
	parts := strings.Fields(commandLine)
	if len(parts) == 0 {
		return nil, errors.New("empty command line")
	}
	cmd := exec.Command(parts[0], parts[1:]...)
	if workDir != "" {
		cmd.Dir = workDir
	}
	if len(env) > 0 {
		cmd.Env = env
	}
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	outR, outW := io.Pipe()
	cmd.Stdout = outW
	cmd.Stderr = outW
	if err := cmd.Start(); err != nil {
		_ = outW.Close()
		return nil, err
	}
	go func() {
		_ = cmd.Wait()
		_ = outW.Close()
	}()
	return &pipePTY{cmd: cmd, stdin: stdin, out: outR}, nil
}
