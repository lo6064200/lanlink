# LANLink v1.9 native update helper

Dependency-free Go (standard library only) executable that replaces the installed
LANLink program after the old process exits, confirms the new one is healthy and
rolls back on failure. It never loads or interprets scripts from the update
directory; its only inputs are its own command line and the job/status JSON files
in the update directory.

Signature and release authorization are **not** verified here. The caller must
verify the Ed25519 signature of the release manifest with its own public key and
write the job only after that check. This helper enforces the two SHA-256 values
and the file layout.

## Build contract

The release build must substitute these four Go string constants in main.go:

| token | value |
| --- | --- |
| `__LANLINK_UPDATE_PUBLIC_KEY__` | Base64 of the raw 32-byte Ed25519 public key, or its 44-byte SPKI DER (prefix `302a300506032b6570032100`) |
| `__LANLINK_UPDATE_KEY_ID__` | non-empty signing key identifier |
| `__LANLINK_UPDATE_HELPER_VERSION__` | helper version, e.g. `1.9.0` |
| `__UPDATE_TARGET_KIND__` | `server` or `portable` |

Compile **all** files in this directory together (main.go, platform_windows.go,
platform_unix.go, go.mod); the build copies only files it is given. Use
`CGO_ENABLED=0 GOTOOLCHAIN=local`, GOOS=windows for `win32` builds and GOOS=linux
for `linux` builds. All four tokens are placeholders until substituted;
validateConfig() refuses to run with placeholders left in

Command line:

```
LANLink-Update.exe <updatesDir> <jobId>     run a job (exit code below)
LANLink-Update.exe --lanlink-update-version print helper version (validates config)
LANLink-Update.exe <updatesDir> probe       atomically write <updatesDir>/probe.json
```

probe.json is `{"version":"…","runtime":"windows/amd64"}`. Job ids must match
`^[a-f0-9-]{20,64}$` and the job file name is `job-<jobId>.json`.

## Files in the update directory

| file | meaning |
| --- | --- |
| `job-<jobId>.json` | input, written by the caller before starting the helper |
| `status-<jobId>.json` | output, atomically replaced at every state change |
| `helper.lock` | O_CREAT|O_EXCL lock (`<pid> <jobId>\n`); removed at exit; a stale lock is not reclaimed automatically |
| `<original>.previous` | backup while installing; deleted after success, consumed by rollback |
| `restart-<jobId>.log` | default append log for child stdout/stderr |
| `ready-<jobId>.json` | default ready file for health.mode=file |

A lock failure exits 6 without touching the original. The helper also refuses to
run when <original>.previous already exists (manual recovery is required).

## Job JSON

Unknown top-level fields are rejected (encoding/json DisallowUnknownFields) and
trailing data after the object is rejected. All fields:

| field | rule |
| --- | --- |
| `id` | equals jobId from the file name |
| `helper` | absolute path to the running helper itself (same file after symlink resolution) |
| `version` | target version, `[0-9A-Za-z][0-9A-Za-z._+-]{0,63}` |
| `kind` | `server` or `portable` (`client` is accepted as an alias of portable) and must equal the compiled kind |
| `platform` | `win32` on Windows, `linux` on Linux |
| `arch` | `x64` or `amd64`; `arm64`; `x86` for 386 where applicable |
| `original` | absolute path of the installed program, in the same directory as the helper, not the helper. Windows basename must be `LANLink-Server.exe` (server) or `LANLink-Client.exe` (portable); Linux basename must start with `LANLink` (case-insensitive) |
| `originalSha256` | 64 hex chars (case-insensitive, trimmed); must equal the current original |
| `file` | absolute path of the downloaded staged executable, must be inside the update directory, not original/helper, a regular file |
| `sha256` | 64 hex chars; must equal the staged file |
| `size` | optional; when non-zero must equal the staged file size |
| `parentPid` | pid of the old process; > 0 and not the helper's own pid. Helper waits until it exits |
| `waitTimeoutMs` | default 120000, range 1000..3600000 |
| `args` | optional arguments for the installed program (no NUL) |
| `env` | optional map of extra environment variables (no NUL; keys must not contain `=`) |
| `cwd` | optional absolute directory; default is the directory of original |
| `health` | optional object, see below; default `{"mode":"process"}` |
| `restartOnRollback` | default true; false keeps the old program stopped after rollback |
| `logFile` | optional absolute path whose parent exists; default `<updatesDir>/restart-<jobId>.log` |

`health` fields: `mode` = `none`, `process`, `file`, `http`; `timeoutMs`
(100..600000); `intervalMs` (10..5000); `file`; `url`.

- `process` (default): timeout 1500 ms, interval 100 ms; healthy when the new
  process is still running at timeout. Exiting before that fails health.
- `file`: default file `<updatesDir>/ready-<jobId>.json`, timeout 60000 ms,
  interval 200 ms. JSON needs `jobId` equal to the job; optional `sha256` and
  `version` are checked when present. The old ready file is removed before the swap.
- `http`: URL hostname must be 127.0.0.1, ::1 or localhost; timeout 60000 ms,
  interval 200 ms. HTTP 2xx = healthy. No proxy is used.
- `none`: no health check, timeout/interval are zeroed.

Environment passed to the new program: helper's environment, then job.env, then
`LANLINK_UPDATE_JOB_ID=<id>`, `LANLINK_UPDATE_HELPER=1` and (file mode)
`LANLINK_UPDATE_READY_FILE=<file>`. An old-program restart after rollback adds
`LANLINK_UPDATE_ROLLED_BACK=1`. Child stdout/stderr are appended to logFile and
stdin is null. Children are detached (Windows DETACHED_PROCESS |
CREATE_NEW_PROCESS_GROUP; POSIX setsid).

## Lifecycle

`validating` → `waiting-parent` → `replacing` → `health-checking` → `success`.

Failures before the swap become `failed`. After the swap a failed start, health
check or final digest check enters `rolling-back` and then `rolled-back`
(optionally restarting the old program) or `rollback-failed`. Every state change
rewrites status JSON atomically (temp file + fsync + rename), and the final
report is also printed as one JSON line on stdout (same structure as status).

Report fields: `state`, `jobId`, `ok`, `exitCode`, `helperVersion`,
`helperKind`, `platform`, `version`, `original`, `sha256`,
`previousSha256`, `backup`, `stage`, `error`, `warning`, `confirmedBy`
(`process-alive` | `ready-file` | `http` | `none`), `childPid`,
`rolledBack`, `rollbackError`, `restartedOld`, `logFile`, `startedAt`,
`updatedAt` (Unix milliseconds). Optional fields are omitted when empty.

Exit codes:

| code | meaning |
| --- | --- |
| 0 | success (new program verified healthy) |
| 2 | bad CLI / invalid compiled config / invalid job id |
| 3 | invalid job JSON or rejected field/path |
| 4 | old parent did not exit before waitTimeoutMs |
| 5 | staged/original digest or size mismatch (original untouched before swap) |
| 6 | install error, lock/backup conflict, or other pre-swap failure |
| 7 | new program failed start/health/final digest → old version restored |
| 8 | rollback itself failed (see state `rollback-failed`, `rollbackError`) |

## Platform mechanics and guarantees

Windows: the staged file is opened with CreateFile(GENERIC_READ | DELETE,
FILE_SHARE_READ only) so it cannot be modified or replaced through another
handle while pinned, and hashed through that handle. After the parent exits the
original is moved to <original>.previous with MoveFileExW(MOVEFILE_WRITE_THROUGH),
then the pinned handle renames the staged file over the original path with
SetFileInformationByHandle(FileRenameInfo). The new digest is verified again via
the same pinned handle (and again by path after the pin is released); on
mismatch the backup is restored and the result is reported. The pin is released
after install, before health checks/rollback. This is what allows a running exe
to be replaced after its process exits and avoids self-replacement problems.

Linux: the staged file is opened O_RDONLY | O_CLOEXEC | O_NOFOLLOW and fstat-ed
(dev/ino); the old file is preserved by hard link to <original>.previous (with a
copy fallback), the pinned file's mode is applied, and the staged file is
atomically renamed over the original path (os.Rename). Digest mismatches rename
the backup back. Linux binaries are cross-compiled amd64/arm64 but **have not
been executed in a Linux environment in this workspace**.

Known limitations: only the SHA-256 values and paths are enforced by this
program (signature/authorization is the caller's job); a stale helper.lock must
be removed manually after confirming no helper is running; there is no download,
retry scheduler or service management; JSON duplicate keys are not rejected
(last value wins); concurrent modification of files outside the helper's own
pin checks is not detectable; if the machine dies during replace the backup must
be restored manually (rollback-failed is reported only while the helper runs).

## Tests (local, not shipped)

- `main_test.go` — unit tests for decodePublicKey, normSHA, strict job JSON,
  ready file rules, defaults, path/field validation, atomic JSON. From this
  directory: `go test ./...` (TestValidateJob is skipped in the placeholder
  source tree and runs in a substituted build).
- `.cache/v19-helper-test/e2e.mjs` — Bun end-to-end harness that builds
  configured server/portable helpers and a fake app, then drives 22 scenarios:
  version/probe/usage, success with process/file/http/none health and portable
  kind, digest and original-sha mismatch, health-failure rollback (with and
  without old restart), parent timeout, existing backup, unknown field, held
  lock, wrong helper path/kind/platform, invalid job id, staged-file pin while
  waiting for parent, and rollback-failed reporting. Last run: 22/22 passed
  on Windows 11 x64 (Go standard-library build, Bun 1.5.0 runner).
- `.cache/v19-helper-test/` also holds fakeapp, configured build dirs and a
  placeholder-config binary; these are test artifacts only.
