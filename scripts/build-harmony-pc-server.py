#!/usr/bin/env python3
"""Build the HarmonyOS PC service bundle from the Linux arm64 standalone server.

HarmonyOS PC ( HarmonyOS 6/7 era ) exposes a Linux compatibility environment
for developer tools.  This bundle therefore carries the Linux arm64 LANLink
server plus a small launcher; it is NOT a native HarmonyOS HAP application.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import tarfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

START_SH = """#!/bin/sh
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
DATA_DIR="${LANLINK_DATA_DIR:-$HERE/lanlink-data}"
mkdir -p "$DATA_DIR"
exec "$HERE/LANLink-Server" --data-dir "$DATA_DIR" --no-open "$@"
"""


def readme(version: str) -> str:
    return f"""# LANLink Server {version} · HarmonyOS 电脑（arm64）

这是给 **HarmonyOS 电脑的 Linux 兼容环境（Linux 子系统 / 融合开发引擎）** 使用的服务端包。
它包含 Linux arm64 的 `LANLink-Server` 独立可执行文件、内置的 DSH 运行资源、内置 frpc（Linux arm64）和一个启动脚本。

> 这不是原生鸿蒙 HAP，也不需要 side-load HAP。HarmonyOS 的移动客户端仍是手机 HAP，不能在本包中运行服务端。
> 此包依赖官方 Linux 兼容环境执行 ELF；请在已提供该环境的 HarmonyOS 电脑上使用。
> 本包的结构、版本和与 Linux arm64 同源的内容已做自动检查，但未在 HarmonyOS 真机上启动验证。

## 启动

```sh
tar -xzf LANLink-Server-HarmonyOS-PC-arm64.tar.gz
cd LANLink-Server-HarmonyOS-PC-arm64
chmod +x LANLink-Server start-lanlink.sh
./start-lanlink.sh
```

- 默认监听 `0.0.0.0:3210`，数据保存在解压目录下 `lanlink-data/`（可用 `LANLINK_DATA_DIR` 或 `--data-dir` 改变）。
- 首次启动会打印初始管理员 `admin` 的临时密码；登录后请立即修改。
- 打开 `http://127.0.0.1:3210` 进入网页管理后台；其他电脑使用子系统可访问的 IPv4 或 FRP 地址。
- 如提示无执行权限，请先确认解压目录未被 `noexec` 挂载，并执行上面的 `chmod`。子系统共享目录若权限受限，请把整个目录复制到 Linux 用户主目录后再启动。
- 不需要 Node.js 或 Bun：运行时已包含在可执行文件中。
- 不需要单独安装 frpc：管理后台「公网接入」会从服务端内置资源解压对应的 Linux arm64 frpc。

## 公网 IPv4（可选）

1. 在一台带公网 IPv4 的 Linux 服务器上运行 frps（frp v0.72.1 的 `frps` 不在本包中）。
2. 在管理后台「公网接入」填写 frps 的地址、端口、token、TCP `remotePort`。
3. 启动公网接入，把显示的公网地址告诉 Windows、macOS、Linux、手机等客户端。

这不是 NAT 打洞；没有公网 IPv4 的 frps 时请使用局域网地址。

## 常用参数

```sh
./start-lanlink.sh --port 3210 --host 0.0.0.0
./LANLink-Server --version
# 数据默认保存在 ./lanlink-data/（停止服务后可复制备份）
```

`start-lanlink.sh` 会在末尾透传额外参数；`--data-dir` 仍可用。
"""


def add_bytes(tf: tarfile.TarFile, name: str, data: bytes, mode: int, mtime: int) -> None:
    info = tarfile.TarInfo(name)
    info.size = len(data)
    info.mode = mode
    info.mtime = mtime
    info.uid = 0
    info.gid = 0
    info.uname = "root"
    info.gname = "root"
    tf.addfile(info, io.BytesIO(data))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--arch", choices=["arm64", "x64"], default="arm64")
    ap.add_argument("--out", default=str(ROOT / "release"))
    ap.add_argument("--server-binary", default="")
    ap.add_argument("--no-compress-check", action="store_true")
    args = ap.parse_args()
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    out_dir = Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    binary = Path(args.server_binary).resolve() if args.server_binary else ROOT / "release" / f"LANLink-Server-Linux-{args.arch}"
    if not binary.is_file():
        raise SystemExit(f"missing Linux server binary: {binary} (build it first with target linux-{args.arch})")
    top = f"LANLink-Server-HarmonyOS-PC-{args.arch}"
    target = out_dir / f"{top}.tar.gz"
    part = target.with_name(target.name + ".part")
    epoch = int(os.environ.get("SOURCE_DATE_EPOCH", str(int(time.time()))))
    data = binary.read_bytes()
    if data[:4] != b"\x7fELF":
        raise SystemExit("input is not an ELF executable: " + str(binary))
    files = [
        ("LANLink-Server", data, 0o755),
        ("start-lanlink.sh", START_SH.encode("utf-8"), 0o755),
        ("README.md", readme(version).encode("utf-8"), 0o644),
    ]
    with tarfile.open(part, "w:gz", compresslevel=6, format=tarfile.PAX_FORMAT) as tf:
        root_info = tarfile.TarInfo(top + "/")
        root_info.type = tarfile.DIRTYPE
        root_info.mode = 0o755
        root_info.mtime = epoch
        root_info.uid = 0
        root_info.gid = 0
        root_info.uname = "root"
        root_info.gname = "root"
        tf.addfile(root_info)
        for name, contents, mode in files:
            add_bytes(tf, top + "/" + name, contents, mode, epoch)
    os.replace(part, target)
    raw_hash = hashlib.sha256(data).hexdigest()
    digest = hashlib.sha256()
    with target.open("rb") as f:
        for chunk in iter(lambda: f.read(4 * 1024 * 1024), b""):
            digest.update(chunk)
    print(f"wrote {target} {target.stat().st_size} bytes sha256 {digest.hexdigest()} source-server-sha256 {raw_hash}")


if __name__ == "__main__":
    main()
