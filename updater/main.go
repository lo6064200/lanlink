// LANLink v1.9 native update helper.
//
// This is a fixed, signed, dependency-free Go program. It never loads or
// interprets scripts from the update directory. Its whole job is:
//
//  1. pin the staged executable with a protected handle/descriptor and
//     verify its SHA-256;
//  2. wait for the old process to exit;
//  3. atomically swap the installed executable, keeping a backup;
//  4. start the new executable and confirm it is healthy;
//  5. roll back (and optionally restart the old executable) on failure.
//
// Signature and release authorization are verified by the calling program
// before it writes the job file; this helper enforces the hashes.
package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"
)

// The release build replaces these four tokens with the embedded producer
// public key (base64 SPKI or raw 32 bytes), its key id, the helper version
// and the target kind ("server" or "portable").
const (
	embeddedPublicKey = "__LANLINK_UPDATE_PUBLIC_KEY__"
	embeddedKeyID     = "__LANLINK_UPDATE_KEY_ID__"
	helperBuild       = "__LANLINK_UPDATE_HELPER_VERSION__"
	helperKind        = "__UPDATE_TARGET_KIND__"
)

const (
	exitOK            = 0
	exitUsage         = 2
	exitInvalid       = 3
	exitParentTimeout = 4
	exitDigest        = 5
	exitInstall       = 6
	exitHealth        = 7
	exitRollback      = 8
)

var (
	jobIDPattern   = regexp.MustCompile("^[a-f0-9-]{20,64}$")
	hexPattern     = regexp.MustCompile("^[0-9a-f]{64}$")
	versionPattern = regexp.MustCompile("^[0-9A-Za-z][0-9A-Za-z._+-]{0,63}$")
)

type healthSpec struct {
	Mode       string "json:\"mode\""
	File       string "json:\"file,omitempty\""
	URL        string "json:\"url,omitempty\""
	TimeoutMs  int    "json:\"timeoutMs,omitempty\""
	IntervalMs int    "json:\"intervalMs,omitempty\""
}

type jobSpec struct {
	ID                string            "json:\"id\""
	Helper            string            "json:\"helper\""
	Version           string            "json:\"version\""
	Kind              string            "json:\"kind\""
	Platform          string            "json:\"platform\""
	Arch              string            "json:\"arch\""
	Original          string            "json:\"original\""
	OriginalSha256    string            "json:\"originalSha256\""
	File              string            "json:\"file\""
	Sha256            string            "json:\"sha256\""
	Size              int64             "json:\"size,omitempty\""
	Args              []string          "json:\"args,omitempty\""
	Env               map[string]string "json:\"env,omitempty\""
	Cwd               string            "json:\"cwd,omitempty\""
	ParentPid         int               "json:\"parentPid\""
	WaitTimeoutMs     int               "json:\"waitTimeoutMs,omitempty\""
	Health            *healthSpec       "json:\"health,omitempty\""
	RestartOnRollback *bool             "json:\"restartOnRollback,omitempty\""
	LogFile           string            "json:\"logFile,omitempty\""
}

type plan struct {
	job               *jobSpec
	dir               string
	helper            string
	original          string
	staged            string
	backup            string
	logFile           string
	readyFile         string
	health            healthSpec
	cwd               string
	restartOnRollback bool
	waitTimeout       time.Duration
}

type report struct {
	State          string "json:\"state\""
	JobID          string "json:\"jobId\""
	OK             bool   "json:\"ok\""
	ExitCode       int    "json:\"exitCode\""
	HelperVersion  string "json:\"helperVersion\""
	HelperKind     string "json:\"helperKind,omitempty\""
	Platform       string "json:\"platform,omitempty\""
	Version        string "json:\"version,omitempty\""
	Original       string "json:\"original,omitempty\""
	Sha256         string "json:\"sha256,omitempty\""
	PreviousSha256 string "json:\"previousSha256,omitempty\""
	Backup         string "json:\"backup,omitempty\""
	Stage          string "json:\"stage,omitempty\""
	Error          string "json:\"error,omitempty\""
	Warning        string "json:\"warning,omitempty\""
	ConfirmedBy    string "json:\"confirmedBy,omitempty\""
	ChildPid       int    "json:\"childPid,omitempty\""
	RolledBack     bool   "json:\"rolledBack,omitempty\""
	RollbackError  string "json:\"rollbackError,omitempty\""
	RestartedOld   bool   "json:\"restartedOld,omitempty\""
	LogFile        string "json:\"logFile,omitempty\""
	StartedAt      int64  "json:\"startedAt\""
	UpdatedAt      int64  "json:\"updatedAt\""
}

type childProc struct {
	pid    int
	proc   *os.Process
	done   chan error
	exited bool
}

func (c *childProc) kill() {
	if c == nil || c.proc == nil || c.exited {
		return
	}
	_ = c.proc.Kill()
	select {
	case <-c.done:
	case <-time.After(5 * time.Second):
	}
}

func main() {
	if len(os.Args) == 2 && os.Args[1] == "--lanlink-update-version" {
		if err := validateConfig(); err != nil {
			fmt.Fprintln(os.Stderr, "LANLink update helper: "+err.Error())
			os.Exit(exitUsage)
		}
		fmt.Println(helperBuild)
		return
	}
	if len(os.Args) == 3 && os.Args[2] == "probe" {
		dir, err := resolveDir(os.Args[1])
		if err != nil {
			fmt.Fprintln(os.Stderr, "LANLink update helper: "+err.Error())
			os.Exit(exitUsage)
		}
		v := map[string]string{"version": helperBuild, "runtime": runtime.GOOS + "/" + runtime.GOARCH}
		if err := writeJSONAtomic(filepath.Join(dir, "probe.json"), v, 0600); err != nil {
			fmt.Fprintln(os.Stderr, "LANLink update helper: "+err.Error())
			os.Exit(exitUsage)
		}
		return
	}
	if len(os.Args) == 3 {
		os.Exit(runJob(os.Args[1], os.Args[2]))
	}
	fmt.Fprintln(os.Stderr, "usage: LANLink-Update <updatesDir> <jobId> | --lanlink-update-version | <updatesDir> probe")
	os.Exit(exitUsage)
}

func platformName() string {
	if runtime.GOOS == "windows" {
		return "win32"
	}
	return runtime.GOOS
}

func archName() string {
	switch runtime.GOARCH {
	case "amd64":
		return "x64"
	case "arm64":
		return "arm64"
	case "386":
		return "x86"
	}
	return runtime.GOARCH
}

func decodePublicKey(s string) (ed25519.PublicKey, error) {
	s = strings.TrimSpace(s)
	if s == "" || strings.HasPrefix(s, "__") {
		return nil, errors.New("更新器缺少签名身份")
	}
	raw, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		return nil, errors.New("内嵌公钥不是有效 base64")
	}
	spkiPrefix := []byte{0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00}
	switch {
	case len(raw) == ed25519.PublicKeySize:
		return ed25519.PublicKey(append([]byte(nil), raw...)), nil
	case len(raw) == len(spkiPrefix)+ed25519.PublicKeySize && bytes.Equal(raw[:len(spkiPrefix)], spkiPrefix):
		return ed25519.PublicKey(append([]byte(nil), raw[len(spkiPrefix):]...)), nil
	}
	return nil, fmt.Errorf("内嵌公钥长度无效（%d 字节）", len(raw))
}

func validateConfig() error {
	if _, err := decodePublicKey(embeddedPublicKey); err != nil {
		return err
	}
	if helperBuild == "" || strings.HasPrefix(helperBuild, "__") || !versionPattern.MatchString(helperBuild) {
		return errors.New("更新器缺少版本标识")
	}
	if embeddedKeyID == "" || strings.HasPrefix(embeddedKeyID, "__") {
		return errors.New("更新器缺少签名密钥标识")
	}
	if helperKind != "server" && helperKind != "portable" {
		return errors.New("更新器缺少目标类型")
	}
	return nil
}

func resolveDir(dir string) (string, error) {
	if strings.TrimSpace(dir) == "" {
		return "", errors.New("缺少更新目录")
	}
	abs, err := filepath.Abs(dir)
	if err != nil {
		return "", err
	}
	real, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return "", fmt.Errorf("更新目录不可用: %w", err)
	}
	fi, err := os.Stat(real)
	if err != nil {
		return "", err
	}
	if !fi.IsDir() {
		return "", errors.New("更新路径不是目录")
	}
	return real, nil
}

func resolvePath(name string) (string, error) {
	if name == "" {
		return "", errors.New("路径为空")
	}
	if !filepath.IsAbs(name) {
		return "", fmt.Errorf("必须是绝对路径: %s", name)
	}
	real, err := filepath.EvalSymlinks(name)
	if err != nil {
		return "", fmt.Errorf("无法解析 %s: %w", name, err)
	}
	return filepath.Clean(real), nil
}

func sameFile(a, b string) bool {
	sa, ea := os.Stat(a)
	sb, eb := os.Stat(b)
	return ea == nil && eb == nil && os.SameFile(sa, sb)
}

func normSHA(s string) (string, error) {
	s = strings.ToLower(strings.TrimSpace(s))
	if !hexPattern.MatchString(s) {
		return "", errors.New("sha256 必须是 64 位十六进制")
	}
	return s, nil
}

func decodeJob(raw []byte) (*jobSpec, error) {
	var js jobSpec
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&js); err != nil {
		return nil, fmt.Errorf("任务文件无效: %w", err)
	}
	if err := dec.Decode(&struct{}{}); err != io.EOF {
		return nil, errors.New("任务文件包含多余内容")
	}
	return &js, nil
}

func readSmallRegular(path string, max int64) ([]byte, error) {
	fi, err := os.Lstat(path)
	if err != nil {
		return nil, err
	}
	if fi.Mode()&os.ModeSymlink != 0 {
		return nil, errors.New("不允许符号链接")
	}
	if !fi.Mode().IsRegular() {
		return nil, errors.New("不是普通文件")
	}
	if fi.Size() > max {
		return nil, errors.New("文件过大")
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, max+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > max {
		return nil, errors.New("文件过大")
	}
	return data, nil
}

func validateJob(j *jobSpec, dir, jobID, selfExe string) (*plan, error) {
	p := &plan{job: j, dir: dir}
	if j.ID != jobID {
		return nil, errors.New("任务 id 与文件名不匹配")
	}
	if !versionPattern.MatchString(j.Version) {
		return nil, errors.New("version 无效")
	}
	kind := strings.ToLower(strings.TrimSpace(j.Kind))
	if kind == "client" {
		kind = "portable"
	}
	if kind != "server" && kind != "portable" {
		return nil, errors.New("kind 必须是 server 或 portable")
	}
	if kind != helperKind {
		return nil, fmt.Errorf("任务类型 %q 与更新器类型 %q 不符", kind, helperKind)
	}
	if want := platformName(); j.Platform != want {
		return nil, fmt.Errorf("platform 必须是 %s", want)
	}
	if want := archName(); j.Arch != want && j.Arch != runtime.GOARCH {
		return nil, fmt.Errorf("arch 必须是 %s", want)
	}

	helper, err := resolvePath(j.Helper)
	if err != nil {
		return nil, fmt.Errorf("helper: %w", err)
	}
	if !sameFile(helper, selfExe) {
		return nil, errors.New("job.helper 不是当前运行的更新器")
	}
	p.helper = helper

	original, err := resolvePath(j.Original)
	if err != nil {
		return nil, fmt.Errorf("original: %w", err)
	}
	ofi, err := os.Stat(original)
	if err != nil {
		return nil, err
	}
	if !ofi.Mode().IsRegular() {
		return nil, errors.New("original 不是普通文件")
	}
	hd, e1 := os.Stat(filepath.Dir(helper))
	od, e2 := os.Stat(filepath.Dir(original))
	if e1 != nil || e2 != nil || !os.SameFile(hd, od) {
		return nil, errors.New("original 必须与 helper 位于同一目录")
	}
	base := filepath.Base(original)
	if runtime.GOOS == "windows" {
		want := "LANLink-Server.exe"
		if kind == "portable" {
			want = "LANLink-Client.exe"
		}
		if !strings.EqualFold(base, want) {
			return nil, fmt.Errorf("原程序文件名必须是 %s", want)
		}
	} else if !strings.HasPrefix(strings.ToLower(base), "lanlink") {
		return nil, errors.New("原程序文件名必须以 LANLink 开头")
	}
	if sameFile(original, helper) {
		return nil, errors.New("original 不能是更新器自身")
	}
	p.original = original
	p.backup = original + ".previous"

	staged, err := resolvePath(j.File)
	if err != nil {
		return nil, fmt.Errorf("file: %w", err)
	}
	rel, err := filepath.Rel(dir, staged)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		return nil, errors.New("staged 文件必须位于更新目录内")
	}
	if staged == original || staged == helper {
		return nil, errors.New("staged 文件不能是原程序或更新器自身")
	}
	sfi, err := os.Stat(staged)
	if err != nil {
		return nil, err
	}
	if !sfi.Mode().IsRegular() {
		return nil, errors.New("staged 文件不是普通文件")
	}
	if j.Size != 0 && j.Size != sfi.Size() {
		return nil, errors.New("staged 文件大小与任务不符")
	}
	p.staged = staged

	if j.Sha256, err = normSHA(j.Sha256); err != nil {
		return nil, err
	}
	if j.OriginalSha256, err = normSHA(j.OriginalSha256); err != nil {
		return nil, err
	}
	if j.ParentPid <= 0 || j.ParentPid == os.Getpid() {
		return nil, errors.New("parentPid 无效")
	}
	wt := 120000
	if j.WaitTimeoutMs != 0 {
		wt = j.WaitTimeoutMs
	}
	if wt < 1000 || wt > 3600000 {
		return nil, errors.New("waitTimeoutMs 必须在 1000..3600000 之间")
	}
	p.waitTimeout = time.Duration(wt) * time.Millisecond

	hs := healthSpec{Mode: "process"}
	if j.Health != nil {
		hs = *j.Health
	}
	hs.Mode = strings.ToLower(strings.TrimSpace(hs.Mode))
	if hs.Mode == "" {
		hs.Mode = "process"
	}
	switch hs.Mode {
	case "none":
		hs.TimeoutMs, hs.IntervalMs = 0, 0
	case "process":
		if hs.TimeoutMs == 0 {
			hs.TimeoutMs = 1500
		}
		if hs.TimeoutMs < 100 || hs.TimeoutMs > 600000 {
			return nil, errors.New("health.timeoutMs 超出范围")
		}
		if hs.IntervalMs == 0 {
			hs.IntervalMs = 100
		}
	case "file":
		if hs.File == "" {
			hs.File = filepath.Join(dir, "ready-"+jobID+".json")
		}
		if !filepath.IsAbs(hs.File) {
			hs.File = filepath.Join(dir, hs.File)
		}
		hs.File = filepath.Clean(hs.File)
		if st, err := os.Stat(filepath.Dir(hs.File)); err != nil || !st.IsDir() {
			return nil, errors.New("health.file 所在目录不存在")
		}
		if hs.TimeoutMs == 0 {
			hs.TimeoutMs = 60000
		}
		if hs.TimeoutMs < 100 || hs.TimeoutMs > 600000 {
			return nil, errors.New("health.timeoutMs 超出范围")
		}
		if hs.IntervalMs == 0 {
			hs.IntervalMs = 200
		}
	case "http":
		u, err := url.Parse(hs.URL)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" {
			return nil, errors.New("health.url 无效")
		}
		h := strings.ToLower(u.Hostname())
		if h != "127.0.0.1" && h != "::1" && h != "localhost" {
			return nil, errors.New("health.url 只能是本机回环地址")
		}
		if hs.TimeoutMs == 0 {
			hs.TimeoutMs = 60000
		}
		if hs.TimeoutMs < 100 || hs.TimeoutMs > 600000 {
			return nil, errors.New("health.timeoutMs 超出范围")
		}
		if hs.IntervalMs == 0 {
			hs.IntervalMs = 200
		}
	default:
		return nil, fmt.Errorf("未知 health.mode: %s", hs.Mode)
	}
	if hs.Mode != "none" && (hs.IntervalMs < 10 || hs.IntervalMs > 5000) {
		return nil, errors.New("health.intervalMs 超出范围")
	}
	p.health = hs
	if hs.Mode == "file" {
		p.readyFile = hs.File
	}

	cwd := filepath.Dir(original)
	if j.Cwd != "" {
		cwd, err = resolvePath(j.Cwd)
		if err != nil {
			return nil, fmt.Errorf("cwd: %w", err)
		}
		if st, err := os.Stat(cwd); err != nil || !st.IsDir() {
			return nil, errors.New("cwd 不是目录")
		}
	}
	p.cwd = cwd

	lf := filepath.Join(dir, "restart-"+jobID+".log")
	if j.LogFile != "" {
		if !filepath.IsAbs(j.LogFile) {
			return nil, errors.New("logFile 必须是绝对路径")
		}
		lf = filepath.Clean(j.LogFile)
		if st, err := os.Stat(filepath.Dir(lf)); err != nil || !st.IsDir() {
			return nil, errors.New("logFile 所在目录不存在")
		}
	}
	p.logFile = lf

	for k, v := range j.Env {
		if k == "" || strings.ContainsAny(k, "=\x00") || strings.ContainsRune(v, 0) {
			return nil, errors.New("env 含无效键值")
		}
	}
	for _, a := range j.Args {
		if strings.ContainsRune(a, 0) {
			return nil, errors.New("args 含 NUL")
		}
	}
	p.restartOnRollback = true
	if j.RestartOnRollback != nil {
		p.restartOnRollback = *j.RestartOnRollback
	}
	return p, nil
}

func runJob(dirArg, jobID string) int {
	if !jobIDPattern.MatchString(jobID) {
		fmt.Fprintln(os.Stderr, "LANLink update helper: invalid job id")
		return exitUsage
	}
	dir, err := resolveDir(dirArg)
	if err != nil {
		fmt.Fprintln(os.Stderr, "LANLink update helper: "+err.Error())
		return exitUsage
	}
	statusPath := filepath.Join(dir, "status-"+jobID+".json")
	rep := &report{JobID: jobID, HelperVersion: helperBuild, HelperKind: helperKind, StartedAt: time.Now().UnixMilli()}
	writeStatus := func() {
		rep.UpdatedAt = time.Now().UnixMilli()
		if err := writeJSONAtomic(statusPath, rep, 0600); err != nil {
			fmt.Fprintln(os.Stderr, "LANLink update helper: status: "+err.Error())
		}
	}
	finish := func(code int) int {
		rep.ExitCode = code
		rep.OK = code == exitOK
		writeStatus()
		out, _ := json.Marshal(rep)
		fmt.Println(string(out))
		return code
	}
	failed := func(code int, stage string, e error) int {
		rep.Stage = stage
		rep.Error = e.Error()
		if rep.State != "rolled-back" && rep.State != "rollback-failed" {
			rep.State = "failed"
		}
		return finish(code)
	}

	if err := validateConfig(); err != nil {
		rep.State = "failed"
		rep.Stage = "config"
		rep.Error = err.Error()
		return finish(exitUsage)
	}
	rep.State = "validating"
	writeStatus()

	lockPath := filepath.Join(dir, "helper.lock")
	lock, err := os.OpenFile(lockPath, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		rep.State = "failed"
		rep.Stage = "lock"
		rep.Error = "已有更新任务正在运行，或上次任务留下了 " + lockPath + "（确认没有更新器运行后可手动删除）"
		return finish(exitInstall)
	}
	_, _ = fmt.Fprintf(lock, "%d %s\n", os.Getpid(), jobID)
	_ = lock.Close()
	defer os.Remove(lockPath)

	raw, err := readSmallRegular(filepath.Join(dir, "job-"+jobID+".json"), 1<<20)
	if err != nil {
		return failed(exitInvalid, "job", fmt.Errorf("无法读取任务文件: %w", err))
	}
	js, err := decodeJob(raw)
	if err != nil {
		return failed(exitInvalid, "job", err)
	}
	selfExe, err := os.Executable()
	if err != nil {
		return failed(exitInvalid, "job", err)
	}
	selfExe, err = resolvePath(selfExe)
	if err != nil {
		return failed(exitInvalid, "job", err)
	}
	p, err := validateJob(js, dir, jobID, selfExe)
	if err != nil {
		return failed(exitInvalid, "job", err)
	}
	rep.Platform = p.job.Platform
	rep.Version = p.job.Version
	rep.Original = p.original
	rep.Sha256 = p.job.Sha256
	rep.PreviousSha256 = p.job.OriginalSha256
	rep.Backup = p.backup
	rep.LogFile = p.logFile
	writeStatus()

	st, err := openPinned(p.staged)
	if err != nil {
		return failed(exitInstall, "staged", fmt.Errorf("无法打开待安装文件: %w", err))
	}
	defer st.Close()
	got, err := st.Sha256()
	if err != nil {
		return failed(exitInstall, "staged", fmt.Errorf("无法读取待安装文件: %w", err))
	}
	if got != p.job.Sha256 {
		return failed(exitDigest, "staged", errors.New("下载包摘要不符"))
	}
	if p.job.Size != 0 && st.Size() != p.job.Size {
		return failed(exitDigest, "staged", errors.New("待安装文件大小与任务不符"))
	}

	rep.State = "waiting-parent"
	writeStatus()
	deadline := time.Now().Add(p.waitTimeout)
	for processAlive(p.job.ParentPid) {
		if time.Now().After(deadline) {
			return failed(exitParentTimeout, "waiting-parent", errors.New("等待旧进程退出超时"))
		}
		time.Sleep(100 * time.Millisecond)
	}

	rep.State = "replacing"
	writeStatus()
	again, err := st.Sha256()
	if err != nil || again != p.job.Sha256 {
		return failed(exitDigest, "staged", errors.New("待安装文件在验证后发生变化"))
	}
	oldSha, oldMode, err := hashFile(p.original)
	if err != nil {
		return failed(exitInstall, "original", fmt.Errorf("无法读取原程序: %w", err))
	}
	if oldSha != p.job.OriginalSha256 {
		return failed(exitDigest, "original", errors.New("原程序摘要与任务不符，未做任何修改"))
	}

	if p.health.Mode == "file" {
		if rerr := os.Remove(p.health.File); rerr != nil && !os.IsNotExist(rerr) {
			return failed(exitInstall, "health", fmt.Errorf("无法清理旧的就绪文件: %w", rerr))
		}
	}
	state, err := swapIn(st, p.original, p.backup, p.job.Sha256, oldSha, oldMode)
	if err != nil {
		rep.Stage = "replace"
		rep.Error = err.Error()
		switch state {
		case "rolled-back":
			rep.State = "rolled-back"
			rep.RolledBack = true
			return finish(exitInstall)
		case "rollback-failed":
			rep.State = "rollback-failed"
			return finish(exitRollback)
		default:
			rep.State = "failed"
			return finish(exitInstall)
		}
	}

	rep.State = "health-checking"
	writeStatus()
	env := buildChildEnv(p, p.readyFile)
	child, err := startChild(p.original, p.job.Args, env, p.cwd, p.logFile)
	if err != nil {
		return rollbackAfter(p, rep, writeStatus, finish, "start", fmt.Errorf("启动新程序失败: %w", err), nil)
	}
	rep.ChildPid = child.pid
	writeStatus()
	confirmedBy, herr := waitHealthy(p, child)
	if herr != nil {
		return rollbackAfter(p, rep, writeStatus, finish, "health", herr, child)
	}
	finalSha, _, ferr := hashFile(p.original)
	if ferr != nil || finalSha != p.job.Sha256 {
		return rollbackAfter(p, rep, writeStatus, finish, "verify", errors.New("安装后的程序摘要发生变化"), child)
	}
	rep.ConfirmedBy = confirmedBy
	rep.State = "success"
	if err := os.Remove(p.backup); err != nil && !os.IsNotExist(err) {
		rep.Warning = "已更新成功，但无法删除旧版本备份: " + err.Error()
	}
	return finish(exitOK)
}

func rollbackAfter(p *plan, rep *report, writeStatus func(), finish func(int) int, stage string, cause error, child *childProc) int {
	rep.Stage = stage
	rep.Error = cause.Error()
	rep.State = "rolling-back"
	writeStatus()
	if child != nil {
		child.kill()
	}
	if err := restoreBackup(p.backup, p.original, p.job.OriginalSha256); err != nil {
		rep.RollbackError = err.Error()
		rep.State = "rollback-failed"
		return finish(exitRollback)
	}
	rep.RolledBack = true
	rep.State = "rolled-back"
	if p.restartOnRollback {
		oldEnv := append(buildChildEnv(p, ""), "LANLINK_UPDATE_ROLLED_BACK=1")
		oc, err := startChild(p.original, p.job.Args, oldEnv, p.cwd, p.logFile)
		if err != nil {
			rep.RollbackError = "旧版重启失败: " + err.Error()
		} else {
			select {
			case werr := <-oc.done:
				rep.RollbackError = "旧版重启后立即退出: " + exitText(werr)
			case <-time.After(400 * time.Millisecond):
				rep.RestartedOld = true
				rep.ChildPid = oc.pid
			}
		}
	}
	return finish(exitHealth)
}

func buildChildEnv(p *plan, readyFile string) []string {
	env := make([]string, 0, len(os.Environ())+len(p.job.Env)+4)
	env = append(env, os.Environ()...)
	for k, v := range p.job.Env {
		env = append(env, k+"="+v)
	}
	env = append(env, "LANLINK_UPDATE_JOB_ID="+p.job.ID, "LANLINK_UPDATE_HELPER=1")
	if readyFile != "" {
		env = append(env, "LANLINK_UPDATE_READY_FILE="+readyFile)
	}
	return env
}

func startChild(path string, args []string, env []string, dir, logFile string) (*childProc, error) {
	lf, err := os.OpenFile(logFile, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0600)
	if err != nil {
		return nil, err
	}
	cmd := exec.Command(path, args...)
	cmd.Dir = dir
	cmd.Env = env
	cmd.Stdout = lf
	cmd.Stderr = lf
	cmd.Stdin = nil
	cmd.SysProcAttr = newSysProcAttr()
	if err := cmd.Start(); err != nil {
		_ = lf.Close()
		return nil, err
	}
	_ = lf.Close()
	c := &childProc{pid: cmd.Process.Pid, proc: cmd.Process, done: make(chan error, 1)}
	go func() { c.done <- cmd.Wait() }()
	return c, nil
}

type readyDoc struct {
	JobID   string "json:\"jobId\""
	Sha256  string "json:\"sha256\""
	Version string "json:\"version\""
}

func readyFileOK(path string, p *plan) (bool, string) {
	data, err := os.ReadFile(path)
	if err != nil {
		return false, ""
	}
	var d readyDoc
	if err := json.Unmarshal(data, &d); err != nil {
		return false, "就绪文件不是有效 JSON"
	}
	if d.JobID != p.job.ID {
		return false, "就绪文件 jobId 不匹配"
	}
	if d.Sha256 != "" && !strings.EqualFold(d.Sha256, p.job.Sha256) {
		return false, "就绪文件 sha256 不匹配"
	}
	if d.Version != "" && d.Version != p.job.Version {
		return false, "就绪文件 version 不匹配"
	}
	return true, ""
}

func probeHTTP(rawurl string) (bool, string) {
	client := &http.Client{Timeout: 1500 * time.Millisecond, Transport: &http.Transport{Proxy: nil}}
	resp, err := client.Get(rawurl)
	if err != nil {
		return false, ""
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return true, ""
	}
	return false, fmt.Sprintf("HTTP %d", resp.StatusCode)
}

func exitText(err error) string {
	if err == nil {
		return "退出码 0"
	}
	return err.Error()
}

func waitHealthy(p *plan, c *childProc) (string, error) {
	h := p.health
	timeout := time.Duration(h.TimeoutMs) * time.Millisecond
	interval := time.Duration(h.IntervalMs) * time.Millisecond
	if interval <= 0 {
		interval = 100 * time.Millisecond
	}
	deadline := time.Now().Add(timeout)
	last := ""
	for {
		switch h.Mode {
		case "none":
			return "none", nil
		case "process":
			select {
			case err := <-c.done:
				c.exited = true
				return "", fmt.Errorf("新程序在确认前退出: %s", exitText(err))
			case <-time.After(timeout):
				return "process-alive", nil
			}
		case "file":
			if ok, why := readyFileOK(h.File, p); ok {
				return "ready-file", nil
			} else if why != "" {
				last = why
			}
		case "http":
			if ok, why := probeHTTP(h.URL); ok {
				return "http", nil
			} else if why != "" {
				last = why
			}
		}
		if time.Now().After(deadline) {
			if last != "" {
				return "", fmt.Errorf("等待新程序健康检查超时: %s", last)
			}
			return "", errors.New("等待新程序健康检查超时")
		}
		select {
		case err := <-c.done:
			c.exited = true
			return "", fmt.Errorf("新程序在确认前退出: %s", exitText(err))
		case <-time.After(interval):
		}
	}
}

func hashFile(path string) (string, os.FileMode, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", 0, err
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil {
		return "", 0, err
	}
	if !fi.Mode().IsRegular() {
		return "", 0, errors.New("不是普通文件")
	}
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", 0, err
	}
	return hex.EncodeToString(h.Sum(nil)), fi.Mode(), nil
}

func writeJSONAtomic(path string, v any, mode os.FileMode) error {
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	tmp := fmt.Sprintf("%s.tmp-%d-%d", path, os.Getpid(), time.Now().UnixNano())
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
	if err != nil {
		return err
	}
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		_ = os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	var rerr error
	for i := 0; i < 20; i++ {
		if rerr = os.Rename(tmp, path); rerr == nil {
			return nil
		}
		time.Sleep(50 * time.Millisecond)
	}
	_ = os.Remove(tmp)
	return rerr
}
