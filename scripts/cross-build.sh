#!/bin/bash
# Cross builds are offline after scripts/bootstrap-cross.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .tools/guest .tools/cross
case "$1" in
windows|windows-check)
source scripts/env.sh
export PATH="$PWD/.tools/mingw/bin:$PATH"
export CARGO_TARGET_X86_64_PC_WINDOWS_GNULLVM_LINKER=x86_64-w64-mingw32-clang
export CC_x86_64_pc_windows_gnullvm=x86_64-w64-mingw32-clang
export AR_x86_64_pc_windows_gnullvm=x86_64-w64-mingw32-ar
export CARGO_BUILD_JOBS=5
unset VITE_ADATOM_QA VITE_ADATOM_PORTABLE_QA ADATOM_TEST_HOME ADATOM_DIAGNOSTIC TAURI_CONFIG
if [ "$1" = windows-check ];then
  export VITE_ADATOM_QA=1 VITE_ADATOM_PORTABLE_QA=1
  export TAURI_CONFIG='{"identifier":"io.github.zergling900.adatom.qa","productName":"Adatom QA"}'
  npm run build > .tools/win-check-assets.log 2>&1 || { tail -20 .tools/win-check-assets.log;exit 1; }
  cargo build --locked --offline -p adatom --features qa-runner,tauri/custom-protocol --target x86_64-pc-windows-gnullvm >.tools/win-check-build.log 2>&1 || { tail -34 .tools/win-check-build.log|cut -c1-240;exit 1; }
  check=target/x86_64-pc-windows-gnullvm/debug
  file "$check/adatom.exe" "$check/WebView2Loader.dll"
  test -s "$check/WebView2Loader.dll"
  python3 - "$check/adatom.exe" <<'PY'
import sys
from pathlib import Path
binary = Path(sys.argv[1]).read_bytes()
for marker in [b"io.github.zergling900.adatom.qa",b"--adatom-fixture-window",b"synthetic offline self-check"]:
    if marker not in binary:
        raise SystemExit("Wrong diagnostic build")
PY
  exit 0
fi
npm run build > .tools/win-assets.log 2>&1 || { tail -20 .tools/win-assets.log;exit 1; }
cargo build --locked --offline -p adatom -p adatom-station -p adatom-store --release --features tauri/custom-protocol --target x86_64-pc-windows-gnullvm >.tools/win-release.log 2>&1 || { tail -40 .tools/win-release.log | cut -c1-300; exit 1; }
file target/x86_64-pc-windows-gnullvm/release/*.exe
test -s target/x86_64-pc-windows-gnullvm/release/WebView2Loader.dll
;;
linux|guest|guest-x64)
source scripts/env.sh
export ZIG_GLOBAL_CACHE_DIR="$PWD/.tools/zig-cache"
export ZIG_LOCAL_CACHE_DIR="$PWD/.tools/zig-local"
export ZIG="$PWD/.tools/zig/ziglang/zig"
export PATH="$PWD/.tools/cross:$PATH"
for binding in x86_64_unknown_linux_musl aarch64_unknown_linux_musl;do
 export CC_${binding}="$PWD/.tools/cross/${binding}-cc"
 export AR_${binding}="$PWD/.tools/cross/zig-ar"
done
export CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld
export CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld
export CARGO_BUILD_JOBS=5
for f in scripts/linux/*-cc scripts/linux/zig-ar; do
  install -m 755 "$f" .tools/cross/
done
if [ "$1" = linux ];then
cargo build --locked --offline --release -p adatom-station -p adatom-store --target x86_64-unknown-linux-musl --target aarch64-unknown-linux-musl > .tools/crosslinux.log 2>&1 || { tail -40 .tools/crosslinux.log;exit 1; }
file target/*-unknown-linux-musl/release/adatom-station
else
arch=aarch64
if [ "$1" = guest-x64 ];then arch=x86_64;fi
cargo test --locked --offline --target "$arch-unknown-linux-musl" -p adatom-core -p adatom-store -p adatom-station --no-run --release --message-format=json >.tools/guest/tests.jsonl 2>.tools/guest/build.log || { tail -23 .tools/guest/build.log; tail -4 .tools/guest/tests.jsonl | cut -c1-180;exit 1; }
tail -3 .tools/guest/build.log
set -e
mkdir -p .tools/guest
xcrun swiftc -module-cache-path "$PWD/.tools/guest/swift-cache" -parse-as-library scripts/linux/Guest.swift -o .tools/guest/run-guest
codesign -s - --force --entitlements scripts/linux/Guest.entitlements .tools/guest/run-guest
set -e
python3 scripts/linux/initrd.py "$arch"
.tools/guest/run-guest >".tools/guest/serial-$arch.log" 2>&1 || { tail -26 ".tools/guest/serial-$arch.log"; exit 1; }
grep -E 'Linux|test result:|ADATOM_|failed|FAILED' ".tools/guest/serial-$arch.log" | tail -18
grep -q ADATOM_LINUX_OK ".tools/guest/serial-$arch.log"
fi
;;
*) echo 'usage: scripts/cross-build.sh windows|windows-check|linux|guest|guest-x64';exit 1;;
esac
