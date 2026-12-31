#!/usr/bin/env python3
"""Package the full LANLink Electron client for Linux x64 or arm64.

Uses the official Electron Linux zip + the same app.asar + the per-target DSH
runtime archive, adds an app icon/desktop entry and writes a tar.gz that keeps
Unix executable bits and symlinks. It cannot run the Linux binary on Windows;
run the artifact on a Linux desktop (or CI) for UI validation.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import shutil
import stat
import subprocess
import sys
import tarfile
import time
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CLIENT = ROOT / "client"
SHARED = ROOT / "shared"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def build_asar(work: Path, node: str, asar_bin: Path) -> tuple[bytes, str]:
    stage = work / "asar-src"
    stage.mkdir(parents=True)
    shutil.copytree(CLIENT, stage / "client")
    shutil.copytree(SHARED, stage / "shared")
    src = stage / "server" / "src"
    src.mkdir(parents=True)
    for name in ("updater.mjs", "update-helper-materialize.mjs", "util.mjs", "embedded-update-keys.mjs"):
        p = ROOT / "server" / "src" / name
        if p.exists():
            shutil.copy2(p, src / name)
    shutil.copy2(ROOT / "package.json", stage / "package.json")
    for extra in ("LICENSE", "LICENSE.md", "NOTICE"):
        if (ROOT / extra).exists():
            shutil.copy2(ROOT / extra, stage / extra)
    out = work / "app.asar"
    result = subprocess.run([node, str(asar_bin), "pack", str(stage), str(out)], capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError("asar pack failed: " + (result.stderr or result.stdout)[-2000:])
    data = out.read_bytes()
    # Verify the packed header is readable and points at the Electron main entry.
    if len(data) < 16 or int.from_bytes(data[:4], "little") != 4:
        raise RuntimeError("unexpected asar header")
    header_size = int.from_bytes(data[4:8], "little")
    json_size = int.from_bytes(data[12:16], "little")
    header = json.loads(data[16:16 + json_size].decode("utf-8"))
    files = header.get("files", {})
    if "client" not in files or "shared" not in files or "package.json" not in files:
        raise RuntimeError("app.asar is missing client/shared/package.json")
    return data, hashlib.sha256(data).hexdigest()


def zip_mode(info: zipfile.ZipInfo) -> int:
    return (info.external_attr >> 16) & 0o7777


def add_zip_entry(zf: zipfile.ZipFile, tf: tarfile.TarFile, info: zipfile.ZipInfo, new_name: str, override_mode: int | None = None) -> None:
    mode = zip_mode(info)
    ti = tarfile.TarInfo(new_name)
    ti.uid = ti.gid = 0
    ti.uname = ti.gname = ""
    ti.mtime = int(time.time())
    if info.is_dir():
        ti.type = tarfile.DIRTYPE
        ti.mode = override_mode if override_mode is not None else (mode or 0o755)
        tf.addfile(ti)
    elif stat.S_ISLNK(mode):
        ti.type = tarfile.SYMTYPE
        ti.mode = 0o777
        ti.linkname = zf.read(info).decode("utf-8")
        tf.addfile(ti)
    else:
        ti.type = tarfile.REGTYPE
        ti.mode = override_mode if override_mode is not None else (mode or 0o644)
        ti.size = info.file_size
        with zf.open(info) as src:
            tf.addfile(ti, src)


def add_bytes(tf: tarfile.TarFile, name: str, data: bytes, mode: int) -> None:
    ti = tarfile.TarInfo(name)
    ti.uid = ti.gid = 0
    ti.uname = ti.gname = ""
    ti.mtime = int(time.time())
    ti.mode = mode
    ti.size = len(data)
    tf.addfile(ti, io.BytesIO(data))


def add_file(tf: tarfile.TarFile, name: str, source: Path, mode: int) -> None:
    ti = tarfile.TarInfo(name)
    ti.uid = ti.gid = 0
    ti.uname = ti.gname = ""
    ti.mtime = int(time.time())
    ti.mode = mode
    ti.size = source.stat().st_size
    with source.open("rb") as f:
        tf.addfile(ti, f)


def build_arch(arch: str, version: str, electron_version: str, electron_dir: Path, out_dir: Path, work: Path, node: str, asar_bin: Path, asar_data: bytes, asar_hash: str) -> Path:
    src_zip = electron_dir / ("electron-v%s-linux-%s.zip" % (electron_version, arch))
    if not src_zip.exists():
        raise SystemExit("missing Electron Linux zip: %s (download electron-v%s-linux-%s.zip into --electron-dir)" % (src_zip, electron_version, arch))
    runtime = ROOT / "runtime" / "v17" / ("linux-" + arch) / "dsh-runtime.tar.gz"
    if not runtime.exists():
        raise SystemExit("missing DSH runtime archive: %s" % runtime)
    moli = ROOT / "assets" / "moli" / ("moli-linux-%s.gz" % arch)
    if not moli.exists():
        raise SystemExit("missing Moli browser runtime: %s (run scripts/fetch-moli.mjs)" % moli)
    top = "LANLink-Linux-%s" % arch
    out_tar = out_dir / ("LANLink-Client-Linux-%s.tar.gz" % arch)
    tmp = out_tar.with_suffix(".tar.gz.part") if str(out_tar).endswith(".tar.gz") else out_tar.with_name(out_tar.name + ".part")
    if tmp.exists():
        tmp.unlink()
    icon_path = ROOT / "assets" / "icon.png"
    icon = icon_path.read_bytes() if icon_path.exists() else None
    counts = {"files": 0, "dirs": 0, "symlinks": 0}
    print("building", arch, "from", src_zip, flush=True)
    with zipfile.ZipFile(src_zip) as zf, tarfile.open(tmp, "w:gz", compresslevel=6) as tf:
        names = {i.filename for i in zf.infolist()}
        exe_entry = "electron" if "electron" in names else next((n for n in names if n.rsplit("/", 1)[-1] == "electron"), "")
        if not exe_entry:
            raise RuntimeError("cannot find Electron executable in " + str(src_zip))
        for info in zf.infolist():
            old = info.filename
            if old.endswith("resources/default_app.asar"):
                continue
            new = top + "/" + old
            mode_override = None
            if old == exe_entry:
                new = top + "/LANLink"
                mode_override = 0o755
            elif old.endswith("chrome-sandbox"):
                mode_override = 0o4755
            add_zip_entry(zf, tf, info, new, mode_override)
            m = zip_mode(info)
            if info.is_dir():
                counts["dirs"] += 1
            elif stat.S_ISLNK(m):
                counts["symlinks"] += 1
            else:
                counts["files"] += 1
        add_bytes(tf, top + "/resources/app.asar", asar_data, 0o644)
        add_file(tf, top + "/resources/dsh-runtime.tar.gz", runtime, 0o644)
        add_file(tf, top + "/resources/moli/moli-runtime.gz", moli, 0o644)
        if icon:
            add_bytes(tf, top + "/resources/lanlink.png", icon, 0o644)
            add_bytes(tf, top + "/lanlink.png", icon, 0o644)
        desktop = ("[Desktop Entry]\nType=Application\nName=LANLink\nName[zh_CN]=邻语 LANLink\nComment=LANLink desktop client\nExec=LANLink %U\nIcon=lanlink\nTerminal=false\nCategories=Network;InstantMessaging;\nStartupWMClass=LANLink\n")
        add_bytes(tf, top + "/lanlink.desktop", desktop.encode("utf-8"), 0o644)
        readme = ("LANLink Linux 客户端 %s (%s)\n\n1. 解压整个目录，保留可执行权限。\n2. 运行目录中的 ./LANLink。首次可填 http://<服务器> :3210（去掉空格）或 https://域名。\n3. 可将 lanlink.desktop 复制到 ~/.local/share/applications/ 并为 Exec 填绝对路径。\n4. 若 Chromium 提示 SUID sandbox 错误，可临时运行 ./LANLink --no-sandbox（请仅在可信内网使用）。\n\n完整说明见随仓 docs/LINUX.md。\n" % (version, arch))
        add_bytes(tf, top + "/README.txt", readme.encode("utf-8"), 0o644)
    os.replace(tmp, out_tar)
    # Structural verification of the produced archive.
    with tarfile.open(out_tar, "r:gz") as tf:
        members = {m.name: m for m in tf.getmembers()}
        exe = members.get(top + "/LANLink")
        if not exe or not exe.mode & 0o111:
            raise RuntimeError("tar executable is missing or not executable")
        if top + "/resources/default_app.asar" in members:
            raise RuntimeError("default_app.asar was not removed")
        if members.get(top + "/resources/app.asar").size != len(asar_data):
            raise RuntimeError("app.asar size mismatch in tar")
        if members.get(top + "/resources/dsh-runtime.tar.gz").size != runtime.stat().st_size:
            raise RuntimeError("dsh runtime size mismatch in tar")
        if members.get(top + "/resources/moli/moli-runtime.gz") is None or members[top + "/resources/moli/moli-runtime.gz"].size != moli.stat().st_size:
            raise RuntimeError("Moli runtime is missing or size mismatch in tar")
        if top + "/chrome-sandbox" in members:
            if not members[top + "/chrome-sandbox"].mode & 0o4000:
                raise RuntimeError("chrome-sandbox lost its setuid bit")
    digest = sha256_file(out_tar)
    print("wrote", out_tar, out_tar.stat().st_size, "bytes", counts, "sha256", digest, "asar-sha256", asar_hash, flush=True)
    return out_tar


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--version", default=None)
    ap.add_argument("--electron-version", default=None)
    ap.add_argument("--electron-dir", type=Path, default=ROOT / ".cache" / "electron")
    ap.add_argument("--out", type=Path, default=ROOT / "release")
    ap.add_argument("--arch", choices=("both", "x64", "arm64"), default="both")
    args = ap.parse_args()
    pkg = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    version = args.version or pkg["version"]
    electron_version = args.electron_version or pkg.get("devDependencies", {}).get("electron", "45.8.2").lstrip("^~")
    node = shutil.which("node")
    if not node:
        raise SystemExit("node is required (used only to pack the asar)")
    asar_bin = ROOT / "node_modules" / "@electron" / "asar" / "bin" / "asar.js"
    if not asar_bin.exists():
        raise SystemExit("missing @electron/asar; run bun install first")
    args.out.mkdir(parents=True, exist_ok=True)
    work = ROOT / ".cache" / ("lanlink-linux-work-" + str(os.getpid()))
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True, exist_ok=True)
    try:
        asar_data, asar_hash = build_asar(work, node, asar_bin)
        print("app.asar", len(asar_data), "sha256", asar_hash, flush=True)
        for arch in (("x64", "arm64") if args.arch == "both" else (args.arch,)):
            build_arch(arch, version, electron_version, args.electron_dir, args.out, work, node, asar_bin, asar_data, asar_hash)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
