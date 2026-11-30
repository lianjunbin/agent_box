#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"
OUT_DIR="${1:-$PWD/local}"
mkdir -p "$OUT_DIR"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

APP_DIR="$TMP_DIR/GitBox.app"
mkdir -p "$APP_DIR/Contents/MacOS" "$APP_DIR/Contents/Resources/server" "$APP_DIR/Contents/Resources/web"

# 构建 Vite + Vue 3 前端产物
if [ ! -d "web/node_modules" ]; then
  (cd web && npm install)
fi
(cd web && npm run build)

cp -X macos/Info.plist "$APP_DIR/Contents/Info.plist"
if [ -f "macos/AppIcon.icns" ]; then
  cp -X macos/AppIcon.icns "$APP_DIR/Contents/Resources/AppIcon.icns"
fi
cp -X server/*.mjs "$APP_DIR/Contents/Resources/server/"
cp -R web/dist/. "$APP_DIR/Contents/Resources/web/"

# 优先构建 arm64 + x86_64 通用二进制，若环境仅支持单架构则回退当前架构
ARCH_BINS=()
for arch in arm64 x86_64; do
  if xcrun swiftc -O \
    -module-cache-path "$TMP_DIR/swift-cache-$arch" \
    -target "${arch}-apple-macos12.0" \
    macos/GitBoxApp.swift \
    -framework AppKit -framework WebKit \
    -o "$TMP_DIR/GitBox-$arch"; then
    ARCH_BINS+=("$TMP_DIR/GitBox-$arch")
  fi
done

if [ "${#ARCH_BINS[@]}" -eq 2 ]; then
  lipo -create "${ARCH_BINS[0]}" "${ARCH_BINS[1]}" -output "$APP_DIR/Contents/MacOS/GitBox"
elif [ "${#ARCH_BINS[@]}" -eq 1 ]; then
  cp "${ARCH_BINS[0]}" "$APP_DIR/Contents/MacOS/GitBox"
else
  echo "Swift 编译失败" >&2
  exit 1
fi

chmod +x "$APP_DIR/Contents/MacOS/GitBox"

codesign --force --sign - "$APP_DIR"
codesign --verify --deep --strict "$APP_DIR"

rm -rf "$OUT_DIR/GitBox.app" "$OUT_DIR/GitBox-macOS.zip"
cp -R "$APP_DIR" "$OUT_DIR/GitBox.app"
ditto -c -k --norsrc --keepParent "$APP_DIR" "$OUT_DIR/GitBox-macOS.zip"

echo "构建完成："
echo "  App: $OUT_DIR/GitBox.app"
echo "  Zip: $OUT_DIR/GitBox-macOS.zip"
