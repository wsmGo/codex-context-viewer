#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
app="${1:-build/Context Lens.app}"
if [[ -e "$app" ]]; then
  echo "目标已存在，请指定新的 .app 输出路径。" >&2
  exit 1
fi
tmp="$(mktemp -d "${TMPDIR:-/tmp}/context-lens-build.XXXXXXXX")"
trap 'rm -rf "$tmp"' EXIT
cache="${SWIFT_MODULE_CACHE:-$tmp/modules}"
mkdir -p "$cache" "$tmp/Lens.iconset"
cache="$(cd "$cache" && pwd -P)"
sdk_version="$(xcrun --sdk macosx --show-sdk-version)"
flags=(-target "$(uname -m)-apple-macosx15.0" -module-cache-path "$cache" -swift-version 5)
if (( ${sdk_version%%.*} >= 26 )); then
  flags+=(-D MACOS_26_SDK)
fi
swiftc "${flags[@]}" -O desktop/{Model,Follow,Panel,Views,main}.swift -o "$tmp/ContextLens"
swiftc -module-cache-path "$cache" -swift-version 5 desktop/icon.swift -o "$tmp/icon"
"$tmp/icon" "$tmp/Lens.iconset"
iconutil -c icns -o "$tmp/Lens.icns" "$tmp/Lens.iconset"
resources="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$resources/desktop" "$resources/plugins/context-viewer"
cp desktop/Info.plist "$app/Contents/"
cp "$tmp/ContextLens" "$app/Contents/MacOS/"
cp "$tmp/Lens.icns" LICENSE "$resources/"
cp desktop/{monitor.ts,worker.ts} "$resources/desktop/"
cp plugins/context-viewer/{sessions.ts,analyze.ts,package.json} "$resources/plugins/context-viewer/"
cp package.json "$resources/"
codesign --sign - "$app"
codesign --verify --strict "$app"
echo "构建成功：$app"
