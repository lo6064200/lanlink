#!/usr/bin/env bash
set -euo pipefail
# Build unsigned (ad-hoc signed) macOS x64 + arm64 LANLink client zips on a Mac (or macOS CI runner).
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
VERSION="$(node -p "require('$HERE/package.json').version")"
ELECTRON_VERSION="$(node -p "require('$HERE/package.json').devDependencies.electron")"
ASAR_VERSION="3.4.1"
WORK="${RUNNER_TEMP:-${TMPDIR:-/tmp}}/lanlink-macos-build"
OUT="$ROOT/release"
mkdir -p "$OUT" "$WORK"
STAGE="$WORK/src"
rm -rf "$STAGE" "$WORK/icon.iconset" "$WORK/lanlink.icns"
mkdir -p "$STAGE"
cp "$HERE/main.cjs" "$HERE/preload.cjs" "$HERE/connect.html" "$HERE/package.json" "$STAGE/"

# Generate the branded .icns from the shared 256px PNG.
ICON="$ROOT/assets/icon.png"
mkdir -p "$WORK/icon.iconset"
for spec in "16 icon_16x16" "32 icon_16x16@2x" "32 icon_32x32" "64 icon_32x32@2x" "128 icon_128x128" "256 icon_128x128@2x" "256 icon_256x256" "512 icon_256x256@2x" "512 icon_512x512" "1024 icon_512x512@2x"; do
  set -- $spec
  sips -z "$1" "$1" "$ICON" --out "$WORK/icon.iconset/$2.png" >/dev/null
done
iconutil -c icns "$WORK/icon.iconset" -o "$WORK/lanlink.icns"

for ARCH in x64 arm64; do
  echo "== building macOS $ARCH =="
  ELECTRON_ZIP="$WORK/electron-v${ELECTRON_VERSION}-darwin-${ARCH}.zip"
  if [ ! -f "$ELECTRON_ZIP" ]; then
    curl -fL --retry 3 --connect-timeout 20 -o "$ELECTRON_ZIP" "https://github.com/electron/electron/releases/download/v${ELECTRON_VERSION}/electron-v${ELECTRON_VERSION}-darwin-${ARCH}.zip"
  fi
  EXTRACT="$WORK/$ARCH"
  rm -rf "$EXTRACT"
  mkdir -p "$EXTRACT"
  ditto -x -k "$ELECTRON_ZIP" "$EXTRACT"
  APP="$EXTRACT/LANLink.app"
  mv "$EXTRACT/Electron.app" "$APP"
  PLIST="$APP/Contents/Info.plist"
  PB=/usr/libexec/PlistBuddy
  deladd() { "$PB" -c "Delete :$1" "$PLIST" >/dev/null 2>&1 || true; "$PB" -c "Add :$1 string $2" "$PLIST" >/dev/null; }
  deladd CFBundleDisplayName "LANLink"
  deladd CFBundleName "LANLink"
  deladd CFBundleIdentifier "com.lanlink.macos"
  deladd CFBundleShortVersionString "$VERSION"
  deladd CFBundleVersion "1"
  deladd CFBundleIconFile "lanlink.icns"
  deladd LSApplicationCategoryType "public.app-category.social-networking"
  deladd NSMicrophoneUsageDescription "LANLink 需要使用麦克风发送语音消息与进行音视频通话。"
  deladd NSCameraUsageDescription "LANLink 需要使用摄像头拍照、扫码与进行视频通话。"
  deladd NSLocalNetworkUsageDescription "LANLink 需要访问局域网以连接自托管的 LANLink 服务器。"
  cp "$WORK/lanlink.icns" "$APP/Contents/Resources/lanlink.icns"
  npx --yes "@electron/asar@$ASAR_VERSION" pack "$STAGE" "$APP/Contents/Resources/app.asar" >/dev/null
  rm -f "$APP/Contents/Resources/default_app.asar"
  # Electron checks Info.plist ElectronAsarIntegrity against the SHA-256 of
  # the ASAR JSON header (not the whole file). Replace the stock entry for
  # default_app.asar before signing. Electron 45 uses the 16-byte prefix:
  # uint32(4), headerSize, pickle payload size, JSON length, JSON bytes.
  ASAR="$APP/Contents/Resources/app.asar"
  ASAR_HASH="$(node -e 'const fs=require("fs"),c=require("crypto");const b=fs.readFileSync(process.argv[1]);const n=b.readUInt32LE(12);process.stdout.write(c.createHash("sha256").update(b.subarray(16,16+n)).digest("hex"));' "$ASAR")"
  "$PB" -c "Delete :ElectronAsarIntegrity" "$PLIST" >/dev/null 2>&1 || true
  "$PB" -c "Add :ElectronAsarIntegrity dict" "$PLIST"
  "$PB" -c "Add :ElectronAsarIntegrity:Resources/app.asar dict" "$PLIST"
  "$PB" -c "Add :ElectronAsarIntegrity:Resources/app.asar:algorithm string SHA256" "$PLIST"
  "$PB" -c "Add :ElectronAsarIntegrity:Resources/app.asar:hash string $ASAR_HASH" "$PLIST"
  # Give the four nested Electron Helper apps LANLink-specific bundle IDs.
  for HELPER in "$APP/Contents/Frameworks/"*.app; do
    HP="$HELPER/Contents/Info.plist"
    [ -f "$HP" ] || continue
    BID="$("$PB" -c "Print :CFBundleIdentifier" "$HP")"
    "$PB" -c "Set :CFBundleIdentifier ${BID/com.github.Electron/com.lanlink.macos}" "$HP"
    DISPLAY="$("$PB" -c "Print :CFBundleDisplayName" "$HP" 2>/dev/null || true)"
    [ -n "$DISPLAY" ] && "$PB" -c "Set :CFBundleDisplayName ${DISPLAY//Electron/LANLink}" "$HP"
    NAME="$("$PB" -c "Print :CFBundleName" "$HP" 2>/dev/null || true)"
    [ -n "$NAME" ] && "$PB" -c "Set :CFBundleName ${NAME//Electron/LANLink}" "$HP"
  done
  codesign --force --deep --sign - "$APP"
  codesign --verify --deep --strict --verbose=2 "$APP"
  /usr/bin/codesign --display --verbose=2 "$APP" 2>&1 | grep -E "Identifier=|Signature=" || true
  OUTZIP="$OUT/LANLink-macOS-${VERSION}-${ARCH}.zip"
  rm -f "$OUTZIP"
  ditto -c -k --keepParent "$APP" "$OUTZIP"
  shasum -a 256 "$OUTZIP"
done
echo "macOS zips written to $OUT"
