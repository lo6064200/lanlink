import { describe, test, expect } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  TARGETS, findTarget, targetFromArgv, nodeExecutableName, frpBinaryName,
  frpcGzipAsset, serverArtifactName, clientArtifactName, runtimeArchivePath,
} from "../shared/platform.mjs";
import { locateRuntimeArchive } from "../shared/dsh-bundle.mjs";

const ROOT = path.resolve(import.meta.dir, "..");
const sha256File = async (file) => {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
};

describe("v1.7 cross-platform target helpers", () => {
  test("covers Windows plus Linux and macOS x64/arm64 targets", () => {
    expect(TARGETS.map((t) => t.id)).toEqual(["win32-x64", "linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64"]);
    expect(findTarget("linux", "amd64").id).toBe("linux-x64");
    expect(findTarget("macos", "aarch64").id).toBe("darwin-arm64");
    expect(findTarget("linux-arm64").platform).toBe("linux");
    expect(findTarget("linux-arm64").arch).toBe("arm64");
    expect(() => findTarget("linux-mips")).toThrow();
  });
  test("parses --target in both forms and defaults to Windows", () => {
    expect(targetFromArgv(["--target=darwin-arm64"]).id).toBe("darwin-arm64");
    expect(targetFromArgv(["--target", "linux-arm64"]).id).toBe("linux-arm64");
    expect(targetFromArgv([]).id).toBe("win32-x64");
  });
  test("uses platform-native runtime, frpc and artifact names", () => {
    expect(nodeExecutableName("win32")).toBe("node.exe");
    expect(nodeExecutableName("linux")).toBe("node");
    expect(frpBinaryName("darwin")).toBe("frpc");
    expect(frpcGzipAsset("linux", "x64")).toBe("frpc-v0.72.1-linux-amd64.gz");
    expect(frpcGzipAsset("darwin", "arm64")).toBe("frpc-v0.72.1-darwin-arm64.gz");
    expect(frpcGzipAsset("win32", "x64")).toBe("frpc.exe.gz");
    expect(serverArtifactName("linux", "arm64")).toBe("LANLink-Server-Linux-arm64");
    expect(serverArtifactName("darwin", "x64")).toBe("LANLink-Server-macOS-x64");
    expect(clientArtifactName("linux", "x64")).toBe("LANLink-Client-Linux-x64.tar.gz");
    expect(runtimeArchivePath(ROOT, findTarget("linux-x64"))).toEndWith(path.join("runtime", "v17", "linux-x64", "dsh-runtime.tar.gz"));
    expect(runtimeArchivePath(ROOT, findTarget("win32-x64"))).toBe(path.join(ROOT, "runtime", "dsh-runtime.tar.gz"));
  });
});

describe("v1.7 target DSH runtime archives (present after build-dsh-runtime)", () => {
  for (const t of TARGETS.filter((x) => x.platform !== "win32")) {
    const archive = runtimeArchivePath(ROOT, t);
    const manifestPath = archive.replace(/dsh-runtime\.tar\.gz$/, "dsh-runtime.json");
    test.skipIf(!fs.existsSync(manifestPath) || !fs.existsSync(archive))(`${t.id} archive matches target manifest`, async () => {
      const m = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      expect(m.target).toBe(t.id);
      expect(m.platform).toBe(t.platform);
      expect(m.arch).toBe(t.arch);
      expect(m.node).toBe("v26.13.1");
      expect(m.version).toBe("0.3.0-rc.4");
      expect(m.packages).toBe(293);
      expect(fs.statSync(archive).size).toBe(m.bytes);
      expect(await sha256File(archive)).toBe(m.sha256);
    });
  }
});

describe("v1.7 server targets and bundled runtime footer (present after build)", () => {
  for (const t of TARGETS.filter((x) => x.platform !== "win32")) {
    const serverPath = path.join(ROOT, "release", serverArtifactName(t.platform, t.arch));
    test.skipIf(!fs.existsSync(serverPath))(`${t.id} standalone server has target header and DSH footer`, async () => {
      const fd = fs.openSync(serverPath, "r");
      const head = Buffer.alloc(32);
      let manifest;
      try {
        fs.readSync(fd, head, 0, 32, 0);
        if (t.platform === "linux") {
          expect(head.subarray(0, 4).toString("hex")).toBe("7f454c46");
          expect(head[4]).toBe(2);
          expect(head.readUInt16LE(18)).toBe(t.arch === "x64" ? 0x3e : 0xb7);
        } else {
          expect(head.readUInt32LE(0)).toBe(0xfeedfacf);
          expect(head.readInt32LE(4)).toBe(t.arch === "x64" ? 0x01000007 : 0x0100000c);
        }
        manifest = JSON.parse(fs.readFileSync(runtimeArchivePath(ROOT, t).replace(/dsh-runtime\.tar\.gz$/, "dsh-runtime.json"), "utf8"));
      } finally { fs.closeSync(fd); }
      const src = locateRuntimeArchive({ executablePath: serverPath, resourcesPath: "", env: {} });
      expect(src && src.kind).toBe("appended");
      expect(src.length).toBe(manifest.bytes);
      expect(src.sha256).toBe(manifest.sha256);
      expect(src.offset).toBe(fs.statSync(serverPath).size - 48 - manifest.bytes);
    });
  }
});
