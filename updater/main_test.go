package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestDecodePublicKey(t *testing.T) {
	pub, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	got, err := decodePublicKey(base64.StdEncoding.EncodeToString(pub))
	if err != nil || !bytes.Equal(got, pub) {
		t.Fatalf("raw key decode: %v", err)
	}
	spki := append([]byte{0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00}, pub...)
	got, err = decodePublicKey(base64.StdEncoding.EncodeToString(spki))
	if err != nil || !bytes.Equal(got, pub) {
		t.Fatalf("spki key decode: %v", err)
	}
	bad := []string{
		"",
		"__LANLINK_UPDATE_PUBLIC_KEY__",
		"not base64!!",
		base64.StdEncoding.EncodeToString([]byte("short")),
		base64.StdEncoding.EncodeToString(append([]byte{0x30, 0x2a, 0x30, 0x05}, pub...)),
	}
	for _, s := range bad {
		if _, err := decodePublicKey(s); err == nil {
			t.Errorf("decodePublicKey(%q) accepted", s)
		}
	}
}

func TestNormSHA(t *testing.T) {
	s, err := normSHA("  " + strings.ToUpper(strings.Repeat("a1", 32)) + "  ")
	if err != nil || s != strings.Repeat("a1", 32) {
		t.Fatalf("normSHA: %q %v", s, err)
	}
	for _, bad := range []string{"", "abc", strings.Repeat("z", 64), strings.Repeat("a", 63), strings.Repeat("a", 65)} {
		if _, err := normSHA(bad); err == nil {
			t.Errorf("normSHA(%q) accepted", bad)
		}
	}
}

func TestDecodeJobStrict(t *testing.T) {
	js, err := decodeJob([]byte(`{"id":"abc","version":"1.9.0"}`))
	if err != nil || js.ID != "abc" || js.Version != "1.9.0" {
		t.Fatalf("valid job decode: %v", err)
	}
	if _, err := decodeJob([]byte(`{"id":"abc","unknownExtra":1}`)); err == nil {
		t.Fatal("unknown field accepted")
	}
	if _, err := decodeJob([]byte(`{"id":"abc"} {"id":"def"}`)); err == nil {
		t.Fatal("trailing object accepted")
	}
	if _, err := decodeJob([]byte(`{"id":`)); err == nil {
		t.Fatal("truncated JSON accepted")
	}
}

func TestReadyFileOK(t *testing.T) {
	dir := t.TempDir()
	p := &plan{job: &jobSpec{ID: "job-1", Sha256: strings.Repeat("a", 64), Version: "1.9.0"}}
	ready := filepath.Join(dir, "ready.json")
	write := func(s string) {
		if err := os.WriteFile(ready, []byte(s), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write(`{"jobId":"job-1","version":"1.9.0","sha256":"` + strings.Repeat("a", 64) + `"}`)
	if ok, why := readyFileOK(ready, p); !ok {
		t.Fatalf("valid ready rejected: %s", why)
	}
	write(`{"jobId":"job-1"}`)
	if ok, _ := readyFileOK(ready, p); !ok {
		t.Fatal("minimal ready rejected")
	}
	write(`{"jobId":"job-2"}`)
	if ok, _ := readyFileOK(ready, p); ok {
		t.Fatal("wrong job id accepted")
	}
	write(`{"jobId":"job-1","sha256":"` + strings.Repeat("b", 64) + `"}`)
	if ok, _ := readyFileOK(ready, p); ok {
		t.Fatal("wrong sha accepted")
	}
	write(`{"jobId":"job-1","version":"1.8.0"}`)
	if ok, _ := readyFileOK(ready, p); ok {
		t.Fatal("wrong version accepted")
	}
	write("not json")
	if ok, _ := readyFileOK(ready, p); ok {
		t.Fatal("invalid JSON accepted")
	}
	if ok, _ := readyFileOK(filepath.Join(dir, "missing.json"), p); ok {
		t.Fatal("missing file accepted")
	}
}

func originalNameForTest(kind string) string {
	if runtime.GOOS == "windows" {
		if kind == "portable" {
			return "LANLink-Client.exe"
		}
		return "LANLink-Server.exe"
	}
	if kind == "portable" {
		return "LANLink-Client"
	}
	return "LANLink-Server"
}

func fixtureJob(t *testing.T, dir string) (*jobSpec, string) {
	t.Helper()
	helper := filepath.Join(dir, "LANLink-Update.exe")
	orig := filepath.Join(dir, originalNameForTest(helperKind))
	staged := filepath.Join(dir, "staged.exe")
	for path, body := range map[string]string{helper: "helper", orig: "old", staged: "new", filepath.Join(dir, "wrongname.bin"): "x"} {
		if err := os.WriteFile(path, []byte(body), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	j := &jobSpec{
		ID:     "0123456789abcdef0123456789abcdef",
		Helper: helper, Version: "1.9.0", Kind: helperKind,
		Platform: platformName(), Arch: archName(),
		Original: orig, OriginalSha256: strings.Repeat("a", 64),
		File: staged, Sha256: strings.Repeat("b", 64),
		Size: 3, ParentPid: os.Getpid() + 1000000,
	}
	return j, helper
}

func TestValidateConfig(t *testing.T) {
	err := validateConfig()
	if strings.HasPrefix(helperKind, "__") {
		if err == nil {
			t.Fatal("placeholder config accepted")
		}
		return
	}
	if err != nil {
		t.Fatalf("configured build rejected by validateConfig: %v", err)
	}
}

func TestValidateJob(t *testing.T) {
	if strings.HasPrefix(helperKind, "__") {
		t.Skip("helperKind is a placeholder in the source tree; run in a substituted build directory")
	}
	dir, err := resolveDir(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	j, helper := fixtureJob(t, dir)
	p, err := validateJob(j, dir, j.ID, helper)
	if err != nil {
		t.Fatalf("valid job rejected: %v", err)
	}
	if p.original != j.Original || p.backup != j.Original+".previous" {
		t.Fatalf("plan paths: %q %q", p.original, p.backup)
	}
	if p.health.Mode != "process" || p.health.TimeoutMs != 1500 || p.health.IntervalMs != 100 {
		t.Fatalf("process health defaults: %+v", p.health)
	}
	if p.waitTimeout != 120*time.Second || !p.restartOnRollback {
		t.Fatalf("timeout/restart defaults: %v %v", p.waitTimeout, p.restartOnRollback)
	}
	if p.cwd != dir {
		t.Fatalf("cwd default: %q", p.cwd)
	}
	if p.logFile != filepath.Join(dir, "restart-"+j.ID+".log") {
		t.Fatalf("log default: %q", p.logFile)
	}

	// Health defaults for the file mode.
	d2, _ := resolveDir(t.TempDir())
	j2, h2 := fixtureJob(t, d2)
	j2.Health = &healthSpec{Mode: "file"}
	p2, err := validateJob(j2, d2, j2.ID, h2)
	if err != nil {
		t.Fatalf("file health rejected: %v", err)
	}
	if p2.health.File != filepath.Join(d2, "ready-"+j2.ID+".json") || p2.health.TimeoutMs != 60000 || p2.health.IntervalMs != 200 || p2.readyFile != p2.health.File {
		t.Fatalf("file health defaults: %+v ready=%q", p2.health, p2.readyFile)
	}
	// none mode clears the timing fields.
	j2.Health = &healthSpec{Mode: "none", TimeoutMs: 5, IntervalMs: 5}
	p2, err = validateJob(j2, d2, j2.ID, h2)
	if err != nil || p2.health.TimeoutMs != 0 || p2.health.IntervalMs != 0 {
		t.Fatalf("none health: %+v %v", p2.health, err)
	}
	// restartOnRollback can be disabled explicitly.
	no := false
	j2.Health = nil
	j2.RestartOnRollback = &no
	p2, err = validateJob(j2, d2, j2.ID, h2)
	if err != nil || p2.restartOnRollback {
		t.Fatalf("restartOnRollback=false ignored: %v %v", err, p2.restartOnRollback)
	}

	other, err := os.MkdirTemp("", "lanlink-update-test-other-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(other) })
	otherOriginal := filepath.Join(other, originalNameForTest(helperKind))
	otherStaged := filepath.Join(other, "staged.exe")
	for _, f := range []string{otherOriginal, otherStaged} {
		if err := os.WriteFile(f, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	var cases = []struct {
		name   string
		mutate func(*jobSpec)
	}{
		{"id mismatch", func(j *jobSpec) { j.ID = strings.Repeat("f", 32) }},
		{"bad version", func(j *jobSpec) { j.Version = "" }},
		{"unknown kind", func(j *jobSpec) { j.Kind = "gadget" }},
		{"wrong kind", func(j *jobSpec) {
			if helperKind == "server" {
				j.Kind = "portable"
			} else {
				j.Kind = "server"
			}
		}},
		{"wrong platform", func(j *jobSpec) { j.Platform = "plan9" }},
		{"wrong arch", func(j *jobSpec) { j.Arch = "mips" }},
		{"helper not self", func(j *jobSpec) { j.Helper = j.Original }},
		{"original outside dir", func(j *jobSpec) { j.Original = otherOriginal }},
		{"original wrong name", func(j *jobSpec) { j.Original = filepath.Join(filepath.Dir(j.Helper), "wrongname.bin") }},
		{"staged outside dir", func(j *jobSpec) { j.File = otherStaged }},
		{"staged equals original", func(j *jobSpec) { j.File = j.Original }},
		{"bad staged sha", func(j *jobSpec) { j.Sha256 = "xyz" }},
		{"bad original sha", func(j *jobSpec) { j.OriginalSha256 = "xyz" }},
		{"size mismatch", func(j *jobSpec) { j.Size = 999 }},
		{"parentPid zero", func(j *jobSpec) { j.ParentPid = 0 }},
		{"wait timeout small", func(j *jobSpec) { j.WaitTimeoutMs = 999 }},
		{"unknown health", func(j *jobSpec) { j.Health = &healthSpec{Mode: "bogus"} }},
		{"remote health", func(j *jobSpec) { j.Health = &healthSpec{Mode: "http", URL: "http://example.com/health"} }},
		{"bad env", func(j *jobSpec) { j.Env = map[string]string{"A=B": "x"} }},
		{"nul arg", func(j *jobSpec) { j.Args = []string{"a" + string(rune(0)) + "b"} }},
		{"relative log", func(j *jobSpec) { j.LogFile = "relative.log" }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			d, err := resolveDir(t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			jj, hh := fixtureJob(t, d)
			tc.mutate(jj)
			if _, err := validateJob(jj, d, "0123456789abcdef0123456789abcdef", hh); err == nil {
				t.Fatal("invalid job accepted")
			}
		})
	}
}

func TestWriteJSONAtomic(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "status.json")
	if err := writeJSONAtomic(path, map[string]string{"state": "ok"}, 0o600); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(path)
	if err != nil || string(data) != `{"state":"ok"}` {
		t.Fatalf("content: %q %v", data, err)
	}
	entries, _ := os.ReadDir(dir)
	if len(entries) != 1 {
		t.Fatalf("leftover temporary files: %d", len(entries))
	}
}
