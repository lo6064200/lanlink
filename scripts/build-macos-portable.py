#!/usr/bin/env python3
"""Build macOS LANLink app zips from the official Electron zip on Windows/Linux/macOS.

This is a cross-platform fallback for mobile/macos/build-macos.sh. It streams the
Electron distribution, patches the bundle metadata, injects app.asar, generates
the .icns and writes a zip that preserves Unix modes and symlinks. It does not
run codesign, so the output is an UNSIGNED app bundle (read RUN-TXT in docs).
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import plistlib
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import time
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HERE = ROOT / "mobile" / "macos"
APP_PREFIX = "Electron.app/"
NEW_PREFIX = "LANLink.app/"


def make_icns(png_path: Path) -> bytes:
    try:
        from PIL import Image
    except Exception as exc:
        raise SystemExit("Pillow is required to generate the macOS icon: " + str(exc))
    img = Image.open(png_path).convert("RGBA")
    chunks = []
    # PNG-backed ICNS entries understood by modern macOS.
    for code, size in ((b"icp4", 16), (b"icp5", 32), (b"icp6", 64), (b"ic07", 128),
                       (b"ic08", 256), (b"ic09", 512), (b"ic10", 1024),
                       (b"ic11", 32), (b"ic12", 64), (b"ic13", 256), (b"ic14", 512)):
        buf = io.BytesIO()
        img.resize((size, size), Image.Resampling.LANCZOS).save(buf, format="PNG")
        data = buf.getvalue()
        chunks.append(code + struct.pack(">I", len(data) + 8) + data)
    body = b"".join(chunks)
    return b"icns" + struct.pack(">I", len(body) + 8) + body


def usage_descriptions(version: str):
    return {
        "CFBundleDisplayName": "LANLink",
        "CFBundleName": "LANLink",
        "CFBundleIdentifier": "com.lanlink.macos",
        "CFBundleShortVersionString": version,
        "CFBundleVersion": "1",
        "CFBundleIconFile": "lanlink.icns",
        "LSApplicationCategoryType": "public.app-category.social-networking",
        "NSMicrophoneUsageDescription": "LANLink 需要使用麦克风发送语音消息与进行音视频通话。",
        "NSCameraUsageDescription": "LANLink 需要使用摄像头拍照、扫码与进行视频通话。",
        "NSLocalNetworkUsageDescription": "LANLink 需要访问局域网以连接自托管的 LANLink 服务器。",
    }


def patch_main_plist(raw: bytes, version: str, asar_hash: str) -> bytes:
    p = plistlib.loads(raw)
    p.update(usage_descriptions(version))
    p["ElectronAsarIntegrity"] = {
        "Resources/app.asar": {"algorithm": "SHA256", "hash": asar_hash}
    }
    return plistlib.dumps(p, fmt=plistlib.FMT_XML, sort_keys=False)


def patch_helper_plist(raw: bytes) -> bytes:
    p = plistlib.loads(raw)
    bid = str(p.get("CFBundleIdentifier", ""))
    if bid.startswith("com.github.Electron"):
        p["CFBundleIdentifier"] = "com.lanlink.macos" + bid[len("com.github.Electron"):]
    for key in ("CFBundleDisplayName", "CFBundleName"):
        value = p.get(key)
        if isinstance(value, str) and "Electron" in value:
            p[key] = value.replace("Electron", "LANLink")
    return plistlib.dumps(p, fmt=plistlib.FMT_XML, sort_keys=False)


def asar_header_hash(path: Path, expected_size: int) -> str:
    data = path.read_bytes()
    if len(data) != expected_size:
        raise RuntimeError("app.asar size changed while hashing")
    if len(data) < 16 or struct.unpack("<I", data[:4])[0] != 4:
        raise RuntimeError("unexpected asar pickle header")
    # ASAR layout observed from @electron/asar 3.4.1: uint32(4), uint32 header
    # size, uint32 pickle payload size (= header size - 4), uint32 JSON length,
    # then the JSON bytes. Integrity hashes those JSON bytes (not the file).
    header_size = struct.unpack("<I", data[4:8])[0]
    pickle_payload = struct.unpack("<I", data[8:12])[0]
    json_size = struct.unpack("<I", data[12:16])[0]
    if header_size < 8 or pickle_payload != header_size - 4 or json_size > header_size - 8:
        raise RuntimeError("unexpected asar header lengths")
    raw = data[16:16 + json_size]
    header = json.loads(raw.decode("utf-8"))
    if "files" not in header:
        raise RuntimeError("asar header is missing files")
    return hashlib.sha256(raw).hexdigest()


def build_asar(work: Path, node: str, asar_bin: Path) -> tuple[bytes, str]:
    stage = work / "asar-src"
    stage.mkdir(parents=True)
    for name in ("main.cjs", "preload.cjs", "connect.html", "package.json"):
        shutil.copy2(HERE / name, stage / name)
    out = work / "app.asar"
    result = subprocess.run([node, str(asar_bin), "pack", str(stage), str(out)],
                            capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError("asar pack failed: " + (result.stderr or result.stdout)[-2000:])
    data = out.read_bytes()
    return data, asar_header_hash(out, len(data))


def add_blob(zout: zipfile.ZipFile, name: str, data: bytes, mode: int) -> None:
    info = zipfile.ZipInfo(name, time.localtime()[:6])
    info.create_system = 3
    info.external_attr = (stat.S_IFREG | (mode & 0o777)) << 16
    info.compress_type = zipfile.ZIP_DEFLATED
    zout.writestr(info, data)


def copy_entry(zin: zipfile.ZipFile, zout: zipfile.ZipFile, info: zipfile.ZipInfo, name: str) -> None:
    out = zipfile.ZipInfo(name, date_time=info.date_time)
    out.create_system = 3
    out.external_attr = info.external_attr
    out.internal_attr = info.internal_attr
    out.extra = info.extra
    mode = info.external_attr >> 16
    if info.is_dir():
        out.compress_type = zipfile.ZIP_STORED
        zout.writestr(out, b"")
    elif stat.S_ISLNK(mode):
        out.compress_type = zipfile.ZIP_STORED
        zout.writestr(out, zin.read(info))
    else:
        out.compress_type = zipfile.ZIP_DEFLATED
        with zin.open(info) as src, zout.open(out, "w") as dst:
            shutil.copyfileobj(src, dst, 1024 * 1024)


def download(url: str, target: Path) -> None:
    print("downloading", url, flush=True)
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(target.suffix + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "lanlink-build/1.6"})
    with urllib.request.urlopen(req, timeout=90) as r, open(tmp, "wb") as f:
        total = int(r.headers.get("Content-Length") or 0)
        n = 0
        while True:
            chunk = r.read(1024 * 1024)
            if not chunk:
                break
            f.write(chunk)
            n += len(chunk)
            if n % (20 * 1024 * 1024) < 1024 * 1024:
                print("  ", n, "/", total, flush=True)
    if total and n != total:
        raise RuntimeError("short download for %s: %d != %d" % (url, n, total))
    os.replace(tmp, target)


def build_arch(arch: str, electron_version: str, version: str, electron_dir: Path,
               out_dir: Path, work: Path, node: str, asar_bin: Path, asar_data: bytes,
               asar_hash: str, icon: bytes) -> Path:
    src_zip = electron_dir / ("electron-v%s-darwin-%s.zip" % (electron_version, arch))
    if not src_zip.exists():
        url = ("https://github.com/electron/electron/releases/download/v%s/"
               "electron-v%s-darwin-%s.zip" % (electron_version, electron_version, arch))
        download(url, src_zip)
    moli = ROOT / "assets" / "moli" / ("moli-darwin-%s.gz" % arch)
    if not moli.exists():
        raise SystemExit("missing Moli browser runtime: %s (run scripts/fetch-moli.mjs)" % moli)
    print("building", arch, "from", src_zip, flush=True)
    out_zip = out_dir / ("LANLink-macOS-%s-%s.zip" % (version, arch))
    tmp = out_zip.with_suffix(".zip.part")
    if tmp.exists():
        tmp.unlink()
    counts = {"symlinks": 0, "files": 0, "dirs": 0}
    with zipfile.ZipFile(src_zip) as zin, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED,
                                                           compresslevel=6, allowZip64=True) as zout:
        for info in zin.infolist():
            old = info.filename
            if old.startswith(APP_PREFIX):
                new = NEW_PREFIX + old[len(APP_PREFIX):]
            elif old == "Electron.app":
                new = NEW_PREFIX.rstrip("/")
            else:
                continue
            if old.endswith("Contents/Resources/default_app.asar"):
                continue
            if old == APP_PREFIX + "Contents/Info.plist":
                add_blob(zout, new, patch_main_plist(zin.read(info), version, asar_hash),
                         (info.external_attr >> 16) & 0o777)
                continue
            if old.endswith("/Contents/Info.plist") and "Contents/Frameworks/" in old:
                # The Info.plist of every nested Helper .app carries the old bundle id.
                add_blob(zout, new, patch_helper_plist(zin.read(info)),
                         (info.external_attr >> 16) & 0o777)
                continue
            copy_entry(zin, zout, info, new)
            mode = info.external_attr >> 16
            if info.is_dir():
                counts["dirs"] += 1
            elif stat.S_ISLNK(mode):
                counts["symlinks"] += 1
            else:
                counts["files"] += 1
        add_blob(zout, NEW_PREFIX + "Contents/Resources/app.asar", asar_data, 0o644)
        moli_data = moli.read_bytes()
        add_blob(zout, NEW_PREFIX + "Contents/Resources/moli/moli-runtime.gz", moli_data, 0o644)
        add_blob(zout, NEW_PREFIX + "Contents/Resources/lanlink.icns", icon, 0o644)
    os.replace(tmp, out_zip)
    # Basic structural verification before declaring success.
    with zipfile.ZipFile(out_zip) as z:
        bad = z.testzip()
        if bad:
            raise RuntimeError("corrupt zip entry: " + bad)
        plist = plistlib.loads(z.read(NEW_PREFIX + "Contents/Info.plist"))
        if plist["CFBundleIdentifier"] != "com.lanlink.macos" or plist["CFBundleShortVersionString"] != version:
            raise RuntimeError("bundle metadata patch failed")
        got = z.read(NEW_PREFIX + "Contents/Resources/app.asar")
        if got != asar_data:
            raise RuntimeError("app.asar mismatch")
        if z.read(NEW_PREFIX + "Contents/Resources/moli/moli-runtime.gz") != moli_data:
            raise RuntimeError("Moli runtime mismatch in macOS zip")
        if plist["ElectronAsarIntegrity"]["Resources/app.asar"]["hash"] != asar_hash:
            raise RuntimeError("asar integrity hash mismatch")
        if any(n.endswith("default_app.asar") for n in z.namelist()):
            raise RuntimeError("default_app.asar was not removed")
        exe_mode = (z.getinfo(NEW_PREFIX + "Contents/MacOS/Electron").external_attr >> 16) & 0o111
        if not exe_mode:
            raise RuntimeError("main executable lost its Unix executable bit")
    print("wrote", out_zip, out_zip.stat().st_size, "bytes", counts, flush=True)
    return out_zip


def main() -> int:
    pkg = json.loads((HERE / "package.json").read_text(encoding="utf-8"))
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--version", default=pkg["version"])
    ap.add_argument("--electron-version", default=pkg["devDependencies"]["electron"])
    ap.add_argument("--electron-dir", type=Path, default=ROOT / ".cache" / "electron")
    ap.add_argument("--out", type=Path, default=ROOT / "release")
    ap.add_argument("--arch", choices=("both", "x64", "arm64"), default="both")
    args = ap.parse_args()
    node = shutil.which("node")
    if not node:
        raise SystemExit("node is required (used only to pack the asar)")
    asar_bin = ROOT / "node_modules" / "@electron" / "asar" / "bin" / "asar.js"
    if not asar_bin.exists():
        raise SystemExit("missing @electron/asar; run bun install (or npm install) first")
    args.out.mkdir(parents=True, exist_ok=True)
    args.electron_dir.mkdir(parents=True, exist_ok=True)
    arches = ("x64", "arm64") if args.arch == "both" else (args.arch,)
    tmp_parent = ROOT / ".cache"
    tmp_parent.mkdir(exist_ok=True)
    # NOTE: avoid tempfile.mkdtemp here. On some Windows sandboxes a directory
    # created with mode 0o700 cannot receive nested files; a normal mkdir can.
    work = tmp_parent / ("lanlink-macos-work-" + str(os.getpid()))
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True, exist_ok=True)
    try:
        asar_data, asar_hash = build_asar(work, node, asar_bin)
        icon = make_icns(ROOT / "assets" / "icon.png")
        print("app.asar", len(asar_data), "header-sha256", asar_hash, flush=True)
        for arch in arches:
            out = build_arch(arch, args.electron_version, args.version, args.electron_dir,
                             args.out, work, node, asar_bin, asar_data, asar_hash, icon)
            digest = hashlib.sha256(out.read_bytes()).hexdigest()
            print("sha256", out.name, digest, flush=True)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
