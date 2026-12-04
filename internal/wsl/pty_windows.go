//go:build windows

package wsl

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	kernel32                 = windows.NewLazySystemDLL("kernel32.dll")
	procCreatePseudoConsole  = kernel32.NewProc("CreatePseudoConsole")
	procResizePseudoConsole  = kernel32.NewProc("ResizePseudoConsole")
	procClosePseudoConsole   = kernel32.NewProc("ClosePseudoConsole")
	procInitializeProcThread = kernel32.NewProc("InitializeProcThreadAttributeList")
	procUpdateProcThread     = kernel32.NewProc("UpdateProcThreadAttribute")
	procDeleteProcThread     = kernel32.NewProc("DeleteProcThreadAttributeList")
)

const (
	procThreadAttributePseudoConsole = 0x00020016
	extendedStartupInfoPresent       = 0x00080000
)

type coord struct {
	X int16
	Y int16
}

type startupInfoEx struct {
	StartupInfo   windows.StartupInfo
	AttributeList uintptr
}

// LocalPTY abstracts a running interactive local shell (ConPTY or pipe fallback).
type LocalPTY interface {
	io.ReadWriteCloser
	Resize(cols, rows int) error
}

type conPTY struct {
	hpc      windows.Handle
	inWrite  *os.File
	outRead  *os.File
	proc     windows.Handle
	thread   windows.Handle
	closeMu  sync.Mutex
	closed   bool
}

func (p *conPTY) Read(b []byte) (int, error) {
	return p.outRead.Read(b)
}

func (p *conPTY) Write(b []byte) (int, error) {
	return p.inWrite.Write(b)
}

func (p *conPTY) Resize(cols, rows int) error {
	if cols <= 0 {
		cols = 80
	}
	if rows <= 0 {
		rows = 24
	}
	if procResizePseudoConsole.Find() != nil {
		return nil
	}
	c := uintptr(uint32(uint16(cols)) | (uint32(uint16(rows)) << 16))
	r1, _, err := procResizePseudoConsole.Call(uintptr(p.hpc), c)
	if r1 != 0 {
		return err
	}
	return nil
}

func (p *conPTY) Close() error {
	p.closeMu.Lock()
	defer p.closeMu.Unlock()
	if p.closed {
		return nil
	}
	p.closed = true
	_ = p.inWrite.Close()
	_ = p.outRead.Close()
	if p.hpc != 0 && procClosePseudoConsole.Find() == nil {
		_, _, _ = procClosePseudoConsole.Call(uintptr(p.hpc))
	}
	if p.proc != 0 {
		_ = windows.TerminateProcess(p.proc, 0)
		_ = windows.CloseHandle(p.proc)
	}
	if p.thread != 0 {
		_ = windows.CloseHandle(p.thread)
	}
	return nil
}

// StartLocalPTY launches a local shell (WSL, PowerShell, CMD, Git Bash) with Windows ConPTY or pipe fallback.
func StartLocalPTY(commandLine, workDir string, env []string, cols, rows int) (LocalPTY, error) {
	if cols <= 0 {
		cols = 100
	}
	if rows <= 0 {
		rows = 30
	}
	if procCreatePseudoConsole.Find() == nil {
		if p, err := startConPTY(commandLine, workDir, cols, rows); err == nil {
			return p, nil
		}
	}
	return startPipePTY(commandLine, workDir, env)
}

func startConPTY(commandLine, workDir string, cols, rows int) (*conPTY, error) {
	inRead, inWrite, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	outRead, outWrite, err := os.Pipe()
	if err != nil {
		_ = inRead.Close()
		_ = inWrite.Close()
		return nil, err
	}

	var hpc windows.Handle
	c := uintptr(uint32(uint16(cols)) | (uint32(uint16(rows)) << 16))
	r1, _, callErr := procCreatePseudoConsole.Call(c, inRead.Fd(), outWrite.Fd(), 0, uintptr(unsafe.Pointer(&hpc)))
	_ = inRead.Close()
	_ = outWrite.Close()
	if r1 != 0 {
		_ = inWrite.Close()
		_ = outRead.Close()
		return nil, fmt.Errorf("CreatePseudoConsole: %v", callErr)
	}

	var attrSize uintptr
	_, _, _ = procInitializeProcThread.Call(0, 1, 0, uintptr(unsafe.Pointer(&attrSize)))
	if attrSize == 0 {
		attrSize = 64
	}
	attrBuf := make([]byte, attrSize)
	attrList := uintptr(unsafe.Pointer(&attrBuf[0]))
	r2, _, err2 := procInitializeProcThread.Call(attrList, 1, 0, uintptr(unsafe.Pointer(&attrSize)))
	if r2 == 0 {
		_, _, _ = procClosePseudoConsole.Call(uintptr(hpc))
		_ = inWrite.Close()
		_ = outRead.Close()
		return nil, fmt.Errorf("InitializeProcThreadAttributeList: %v", err2)
	}
	defer func() {
		_, _, _ = procDeleteProcThread.Call(attrList)
	}()

	r3, _, err3 := procUpdateProcThread.Call(attrList, 0, procThreadAttributePseudoConsole, uintptr(hpc), unsafe.Sizeof(hpc), 0, 0)
	if r3 == 0 {
		_, _, _ = procClosePseudoConsole.Call(uintptr(hpc))
		_ = inWrite.Close()
		_ = outRead.Close()
		return nil, fmt.Errorf("UpdateProcThreadAttribute: %v", err3)
	}

	var si startupInfoEx
	si.StartupInfo.Cb = uint32(unsafe.Sizeof(si))
	si.AttributeList = attrList

	cmdPtr, err := windows.UTF16PtrFromString(commandLine)
	if err != nil {
		_, _, _ = procClosePseudoConsole.Call(uintptr(hpc))
		_ = inWrite.Close()
		_ = outRead.Close()
		return nil, err
	}
	var dirPtr *uint16
	if strings.TrimSpace(workDir) != "" {
		dirPtr, _ = windows.UTF16PtrFromString(workDir)
	}

	var pi windows.ProcessInformation
	if err := windows.CreateProcess(
		nil,
		cmdPtr,
		nil,
		nil,
		false,
		extendedStartupInfoPresent,
		nil,
		dirPtr,
		&si.StartupInfo,
		&pi,
	); err != nil {
		_, _, _ = procClosePseudoConsole.Call(uintptr(hpc))
		_ = inWrite.Close()
		_ = outRead.Close()
		return nil, err
	}

	return &conPTY{
		hpc:     hpc,
		inWrite: inWrite,
		outRead: outRead,
		proc:    pi.Process,
		thread:  pi.Thread,
	}, nil
}

type pipePTY struct {
	cmd   *exec.Cmd
	stdin io.WriteCloser
	out   io.ReadCloser
}

func (p *pipePTY) Read(b []byte) (int, error)         { return p.out.Read(b) }
func (p *pipePTY) Write(b []byte) (int, error)        { return p.stdin.Write(b) }
func (p *pipePTY) Resize(_, _ int) error              { return nil }
func (p *pipePTY) Close() error {
	_ = p.stdin.Close()
	_ = p.out.Close()
	if p.cmd.Process != nil {
		_ = p.cmd.Process.Kill()
	}
	return nil
}

func startPipePTY(commandLine, workDir string, env []string) (LocalPTY, error) {
	parts := strings.Fields(commandLine)
	if len(parts) == 0 {
		return nil, errors.New("empty command line")
	}
	cmd := exec.Command(parts[0], parts[1:]...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	if workDir != "" {
		cmd.Dir = workDir
	}
	if len(env) > 0 {
		cmd.Env = append(os.Environ(), env...)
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
