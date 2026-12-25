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
  cp docs/{STATION,SYNC_PROTOCOL,USER_GUIDE,TRANSLATION,RESEARCH_DATA,PROJECT_WORKSPACE,PORTABLE_BACKUP}.md "$work/$1/docs/"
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
diagnostic="$prefix-windows-x64-check"
check=target/x86_64-pc-windows-gnullvm/debug
mkdir -p "$work/$diagnostic"
for item in adatom.exe WebView2Loader.dll; do
  file "$check/$item" |grep -q 'x86-64'
done
python3 - "$check/adatom.exe" "target/x86_64-pc-windows-gnullvm/release/adatom.exe" <<'PY'
from pathlib import Path
import sys
qa, prod = (Path(x).read_bytes() for x in sys.argv[1:])
for marker in [b"io.github.zergling900.adatom.qa", b"--adatom-fixture-window", b"synthetic offline self-check"]:
    if marker not in qa:
        raise SystemExit("Missing self-check marker")
for marker in [b"--adatom-fixture-window", b"synthetic offline self-check"]:
    if marker in prod:
        raise SystemExit("Diagnostic code in production")
PY
cp "$check/adatom.exe" "$work/$diagnostic/Adatom-check.exe"
cp "$check/WebView2Loader.dll" "$work/$diagnostic/"
cat > "$work/$diagnostic/README.txt" <<'EOF'
Adatom · Windows 11 x64 离线自检

解压全部文件，保留同目录的 WebView2Loader.dll。需要已安装 WebView2 Runtime。
双击 Adatom-check.exe。无须安装开发工具，无须连接 Zotero、云盘或模型。
自检依次打开三次窗口，请等它们自己关闭。不需要拖入自己的文献。
控制台最后显示 PASS 或 FAIL，按回车关闭。在终端可加 --no-pause 并读取退出码。
本程序只用临时合成样本。正常完成后清理样本，不自动上传报告。
app_peak_bytes 是应用进程的峰值工作集，不包括独立 WebView2 子进程。
dpr 是设备像素比。ink_outside_css 表示文字超出可选层的最大边距。
center_y_css 是文字层与绘制文字的纵向中心偏差。highlight_delta_css 是选区转成高亮后的最大坐标或尺寸偏差。以上距离均为 CSS 像素。
自检不覆盖真实鼠标拖放、触控、云盘登录、OCR 或 TeX。已交叉编译，尚未在 Windows 实机运行。
这是独立的合成测试程序。日常阅读和保存请使用正式包内的 adatom.exe。
EOF
(cd "$work" && /usr/bin/zip -q -X -r "$out/$diagnostic.zip" "$diagnostic")
unzip -tq "$out/$diagnostic.zip"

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
