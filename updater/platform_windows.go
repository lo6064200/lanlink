//go:build windows

package main

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"syscall"
	"time"
	"unsafe"
)

const (
	fileRenameInfoClass            = 3
	processQueryLimitedInformation = 0x1000
	stillActive                    = 259
	moveFileWriteThrough           = 0x8
	deleteAccess                   = 0x00010000
	detachedProcess                = 0x00000008
	createNewProcessGroup          = 0x00000200
	fileFlagSequentialScan         = 0x08000000
)

var (
	modkernel32                    = syscall.NewLazyDLL("kernel32.dll")
	procSetFileInformationByHandle = modkernel32.NewProc("SetFileInformationByHandle")
	procMoveFileExW                = modkernel32.NewProc("MoveFileExW")
)

type pinnedFile struct {
	file   *os.File
	handle syscall.Handle
	path   string
	size   int64
}

func openPinned(path string) (*pinnedFile, error) {
	p16, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return nil, err
	}
	h, err := syscall.CreateFile(p16, syscall.GENERIC_READ|deleteAccess, syscall.FILE_SHARE_READ, nil,
		syscall.OPEN_EXISTING, syscall.FILE_ATTRIBUTE_NORMAL|fileFlagSequentialScan, 0)
	if err != nil {
		return nil, err
	}
	f := os.NewFile(uintptr(h), path)
	fi, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return nil, err
	}
	if !fi.Mode().IsRegular() {
		_ = f.Close()
		return nil, errors.New("不是普通文件")
	}
	return &pinnedFile{file: f, handle: h, path: path, size: fi.Size()}, nil
}

func (p *pinnedFile) Size() int64 { return p.size }

func (p *pinnedFile) Sha256() (string, error) {
	if _, err := p.file.Seek(0, io.SeekStart); err != nil {
		return "", err
	}
	h := sha256.New()
	if _, err := io.Copy(h, p.file); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func (p *pinnedFile) Close() error { return p.file.Close() }

// renameTo moves the file behind the pinned handle to dst. The handle was
// opened with DELETE access and share mode READ only, so the file cannot be
// modified or replaced through another handle while it is pinned.
func (p *pinnedFile) renameTo(dst string) error {
	dst16, err := syscall.UTF16FromString(dst)
	if err != nil {
		return err
	}
	nameLen := (len(dst16) - 1) * 2
	rootOff := 4
	if unsafe.Sizeof(uintptr(0)) == 8 {
		rootOff = 8
	}
	nameOff := rootOff + int(unsafe.Sizeof(uintptr(0))) + 4
	buf := make([]byte, nameOff+nameLen)
	// FILE_RENAME_INFO: union{BOOLEAN ReplaceIfExists; DWORD Flags} (0 => do
	// not replace an existing destination), HANDLE RootDirectory (NULL),
	// DWORD FileNameLength, WCHAR FileName[].
	binary.LittleEndian.PutUint32(buf[nameOff-4:nameOff], uint32(nameLen))
	for i, u := range dst16[:len(dst16)-1] {
		binary.LittleEndian.PutUint16(buf[nameOff+i*2:], u)
	}
	r1, _, e1 := procSetFileInformationByHandle.Call(uintptr(p.handle), fileRenameInfoClass,
		uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	if r1 == 0 {
		return fmt.Errorf("SetFileInformationByHandle: %w", e1)
	}
	p.path = dst
	return nil
}

func moveNoReplace(src, dst string) error {
	s, err := syscall.UTF16PtrFromString(src)
	if err != nil {
		return err
	}
	d, err := syscall.UTF16PtrFromString(dst)
	if err != nil {
		return err
	}
	r1, _, e1 := procMoveFileExW.Call(uintptr(unsafe.Pointer(s)), uintptr(unsafe.Pointer(d)), moveFileWriteThrough)
	if r1 == 0 {
		return e1
	}
	return nil
}

func moveWithRetry(src, dst string) error {
	var err error
	for i := 0; i < 60; i++ {
		if err = moveNoReplace(src, dst); err == nil {
			return nil
		}
		time.Sleep(150 * time.Millisecond)
	}
	return err
}

func removeWithRetry(path string) error {
	var err error
	for i := 0; i < 60; i++ {
		err = os.Remove(path)
		if err == nil || errors.Is(err, os.ErrNotExist) {
			return nil
		}
		time.Sleep(150 * time.Millisecond)
	}
	return err
}

func swapIn(p *pinnedFile, original, backup, newSha, oldSha string, oldMode os.FileMode) (string, error) {
	if _, err := os.Lstat(backup); err == nil {
		return "", fmt.Errorf("已有保留的旧版本文件 %s，请手动恢复", backup)
	} else if !os.IsNotExist(err) {
		return "", err
	}
	if err := moveWithRetry(original, backup); err != nil {
		return "", fmt.Errorf("不能移动旧程序（可能仍被占用）: %w", err)
	}
	if err := p.renameTo(original); err != nil {
		if rerr := moveWithRetry(backup, original); rerr != nil {
			return "rollback-failed", fmt.Errorf("重命名新程序失败: %v；恢复旧程序失败: %v", err, rerr)
		}
		return "rolled-back", fmt.Errorf("重命名新程序失败，已恢复旧程序: %w", err)
	}
	// Verify through the same pinned handle: Go's os.Open on Windows asks for
	// a share mode without DELETE, which conflicts with our still-open handle
	// that holds DELETE access. Reading back through the pin is both possible
	// and stronger (it reads the very file we renamed into place).
	got, herr := p.Sha256()
	if herr == nil && got != newSha {
		herr = errors.New("摘要不符")
	}
	if herr != nil {
		_ = p.Close()
		if rerr := restoreBackup(backup, original, oldSha); rerr != nil {
			return "rollback-failed", fmt.Errorf("新程序摘要验证失败(%v)；恢复旧程序失败: %v", herr, rerr)
		}
		return "rolled-back", fmt.Errorf("新程序摘要验证失败，已恢复旧程序: %v", herr)
	}
	// Release the pin before returning: the caller re-hashes the path and may
	// need to remove/rename it during rollback, both blocked while the pin is open.
	if cerr := p.Close(); cerr != nil {
		if rerr := restoreBackup(backup, original, oldSha); rerr != nil {
			return "rollback-failed", fmt.Errorf("关闭句柄失败(%v)；恢复旧程序失败: %v", cerr, rerr)
		}
		return "rolled-back", fmt.Errorf("关闭句柄失败，已恢复旧程序: %v", cerr)
	}
	got2, _, err2 := hashFile(original)
	if err2 != nil || got2 != newSha {
		if rerr := restoreBackup(backup, original, oldSha); rerr != nil {
			return "rollback-failed", fmt.Errorf("新程序路径摘要验证失败(%v)；恢复旧程序失败: %v", err2, rerr)
		}
		return "rolled-back", fmt.Errorf("新程序路径摘要验证失败，已恢复旧程序: %v", err2)
	}
	return "", nil
}

func restoreBackup(backup, original, oldSha string) error {
	if err := removeWithRetry(original); err != nil {
		return err
	}
	if err := moveWithRetry(backup, original); err != nil {
		return err
	}
	got, _, err := hashFile(original)
	if err != nil {
		return err
	}
	if got != oldSha {
		return errors.New("恢复后的旧程序摘要不符")
	}
	return nil
}

func processAlive(pid int) bool {
	if pid <= 0 {
		return false
	}
	h, err := syscall.OpenProcess(processQueryLimitedInformation, false, uint32(pid))
	if err != nil {
		return false
	}
	defer syscall.CloseHandle(h)
	var code uint32
	if err := syscall.GetExitCodeProcess(h, &code); err != nil {
		return false
	}
	return code == stillActive
}

func newSysProcAttr() *syscall.SysProcAttr {
	return &syscall.SysProcAttr{CreationFlags: createNewProcessGroup | detachedProcess}
}
