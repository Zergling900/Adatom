#!/bin/bash
# Local cross-platform archives, run from an Apple Silicon development host.
# Use only the file list below. Never package a working directory or library.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh
version="$(node --input-type=module -e "
import {readFileSync} from 'node:fs';
const read=path=>JSON.parse(readFileSync(path,'utf8')).version
const v=read('package.json')
if(v!==read('src-tauri/tauri.conf.json')||!/^[0-9]+\.[0-9]+\.[0-9]+$/.test(v))process.exit(1)
console.log(v)
")"
output="releases/$version"
if [ -n "${1-}" ]; then
  [[ "$1" =~ ^[a-zA-Z0-9_-]+$ ]] || exit 1
  output="releases/$version-$1"
fi
[[ ! -e "$output" ]] || { echo "Destination exists. Pass a new suffix to keep both builds.";exit 1; }
mkdir -p releases .tools
work="$(mktemp -d "$PWD/.tools/pack.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
export COPYFILE_DISABLE=1
out="$work/release"
mkdir "$out"
prefix="Adatom-$version"
app=target/release/bundle/macos/Adatom.app
codesign --verify --deep --strict "$app"
test "$(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist")" = io.github.zergling900.adatom
test "$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" = "$version"
file "$app/Contents/MacOS/adatom" | grep -q arm64
ditto -c -k --norsrc --keepParent "$app" "$out/$prefix-macos-arm64.zip"
ditto -x -k "$out/$prefix-macos-arm64.zip" "$work/unpack"
codesign --verify --deep --strict "$work/unpack/Adatom.app"

folder() {
  mkdir -p "$work/$1/docs"
  cp docs/{STATION,SYNC_PROTOCOL,USER_GUIDE,RESEARCH_DATA}.md "$work/$1/docs/"
  python3 - "$work/$1/docs" <<'PY'
from pathlib import Path
import re, sys
from urllib.parse import unquote, urlsplit

root = Path(sys.argv[1]).resolve()
for doc in root.glob("*.md"):
    for link in re.findall(r"\]\(([^()\s]+)\)", doc.read_text(encoding="utf-8")):
        uri = urlsplit(link)
        if uri.scheme in ("http", "https", "mailto") or link.startswith("#"):
            continue
        file = (doc.parent / unquote(uri.path)).resolve()
        if uri.scheme or uri.netloc or root not in file.parents or not file.is_file():
            raise SystemExit(f"Unresolved offline link in {doc.name}: {link}")
PY
}

win="$prefix-windows-x64"
folder "$win"
for item in adatom.exe adatom-station.exe adatom-library.exe WebView2Loader.dll;do
  binary="target/x86_64-pc-windows-gnullvm/release/$item"
  file "$binary" |grep -q 'x86-64'
  cp "$binary" "$work/$win/"
done
cat > "$work/$win/README.txt" <<'EOF'
Adatom · Windows 11 x64

先解压整个文件夹，再打开 adatom.exe。请将 WebView2Loader.dll 保留在同一目录。
需要 Microsoft Edge WebView2 Runtime。可选英文 OCR 使用系统程序目录 Tesseract-OCR 中的 Tesseract。
使用说明在 docs/USER_GUIDE.md。现有本机库不会随更新包移动。
此为 macOS 交叉编译的私人构建，尚未经 Windows 原生窗口验收和公开发行签名。
先用测试文献验证阅读、保存和重启，再考虑配对。包内没有用户文献、账户或密钥。
EOF
(cd "$work" && /usr/bin/zip -q -X -r "$out/$win.zip" "$win")
unzip -tq "$out/$win.zip"
for tuple in 'linux-arm64 aarch64-unknown-linux-musl/release' 'linux-x64 x86_64-unknown-linux-musl/release' 'macos-arm64-cli release';do
  read -r platform bin <<< "$tuple"
  name="$prefix-$platform"
  folder "$name"
  for item in adatom-station adatom-library;do
    test -x "target/$bin/$item"
    cp "target/$bin/$item" "$work/$name/"
  done
  tar -C "$work" -czf "$out/$name.tar.gz" "$name"
  tar -C "$work/unpack" -xzf "$out/$name.tar.gz"
  for item in adatom-station adatom-library;do
    test -x "$work/unpack/$name/$item"
    cmp "target/$bin/$item" "$work/unpack/$name/$item"
  done
done
(cd "$out" && shasum -a 256 *.zip *.tar.gz > SHA256SUMS && shasum -a 256 -c SHA256SUMS)
mv "$out" "$output"
echo "Local packages in $output"
