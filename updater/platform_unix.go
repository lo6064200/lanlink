//go:build !windows

package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"
	"syscall"
)

type pinnedFile struct {
	file *os.File
	path string
	dev  uint64
	ino  uint64
	size int64
}

func openPinned(path string) (*pinnedFile, error) {
	fd, err := syscall.Open(path, syscall.O_RDONLY|syscall.O_CLOEXEC|syscall.O_NOFOLLOW, 0)
	if err != nil {
		return nil, err
	}
	f := os.NewFile(uintptr(fd), path)
	var st syscall.Stat_t
	if err := syscall.Fstat(fd, &st); err != nil {
		_ = f.Close()
		return nil, err
	}
	if st.Mode&syscall.S_IFMT != syscall.S_IFREG {
		_ = f.Close()
		return nil, errors.New("不是普通文件")
	}
	return &pinnedFile{file: f, path: path, dev: uint64(st.Dev), ino: uint64(st.Ino), size: st.Size}, nil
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

func (p *pinnedFile) pathStillPinned() error {
	fi, err := os.Lstat(p.path)
	if err != nil {
		return err
	}
	st, ok := fi.Sys().(*syscall.Stat_t)
	if !ok {
		return errors.New("无法读取文件身份")
	}
	if uint64(st.Dev) != p.dev || uint64(st.Ino) != p.ino {
		return errors.New("staged 文件在验证后被替换")
	}
	return nil
}

func copyBackup(src, dst string, mode os.FileMode) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode.Perm())
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		_ = os.Remove(dst)
		return err
	}
	if err := out.Sync(); err != nil {
		_ = out.Close()
		_ = os.Remove(dst)
		return err
	}
	if err := out.Close(); err != nil {
		_ = os.Remove(dst)
		return err
	}
	return nil
}

// swapIn atomically replaces original with the pinned staged file. On POSIX
// the old inode stays reachable through a hard-link backup (or a copy when
// hard links are unavailable) until the new file's digest has been verified.
func swapIn(p *pinnedFile, original, backup, newSha, oldSha string, oldMode os.FileMode) (string, error) {
	if _, err := os.Lstat(backup); err == nil {
		return "", fmt.Errorf("已有保留的旧版本文件 %s，请手动恢复", backup)
	} else if !os.IsNotExist(err) {
		return "", err
	}
	if err := os.Link(original, backup); err != nil {
		if cerr := copyBackup(original, backup, oldMode); cerr != nil {
			_ = os.Remove(backup)
			return "", fmt.Errorf("无法备份旧程序: %v / %v", err, cerr)
		}
	}
	if err := p.pathStillPinned(); err != nil {
		_ = os.Remove(backup)
		return "", err
	}
	if err := p.file.Chmod(oldMode.Perm()); err != nil {
		_ = os.Remove(backup)
		return "", fmt.Errorf("设置新程序权限失败: %w", err)
	}
	if err := os.Rename(p.path, original); err != nil {
		_ = os.Remove(backup)
		return "", fmt.Errorf("原子替换失败: %w", err)
	}
	got, _, err := hashFile(original)
	if err != nil || got != newSha {
		if rerr := restoreBackup(backup, original, oldSha); rerr != nil {
			return "rollback-failed", fmt.Errorf("新程序摘要验证失败(%v)，恢复旧程序也失败: %v", err, rerr)
		}
		return "rolled-back", errors.New("新程序摘要验证失败，已恢复旧程序")
	}
	return "", nil
}

func restoreBackup(backup, original, oldSha string) error {
	if err := os.Rename(backup, original); err != nil {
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
	if err := syscall.Kill(pid, 0); err != nil {
		return errors.Is(err, syscall.EPERM)
	}
	// A zombie parent has exited but may not have been reaped yet.
	if b, err := os.ReadFile(fmt.Sprintf("/proc/%d/stat", pid)); err == nil {
		s := string(b)
		if i := strings.LastIndexByte(s, ')'); i >= 0 && i+2 < len(s) {
			if s[i+2] == 'Z' || s[i+2] == 'X' {
				return false
			}
		}
	}
	return true
}

func newSysProcAttr() *syscall.SysProcAttr {
	return &syscall.SysProcAttr{Setsid: true}
}
