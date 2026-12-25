#!/bin/bash
# Optional cross-build dependencies, installed only within this checkout.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -sm)" == 'Darwin arm64' ]] || { echo "Use an Apple Silicon build host"; exit 1; }
source scripts/env.sh
mkdir -p .tools/guest
verified_download(){
  local url=$1 file=$2 digest=$3
  if [[ ! -f "$file" ]];then
    curl --proto '=https' --proto-redir '=https' -fLsS --max-time 300 --retry 2 "$url" -o "$file.partial"
    printf '%s  %s\n' "$digest" "$file.partial" | shasum -a 256 -c -
    mv "$file.partial" "$file"
  fi
  printf '%s  %s\n' "$digest" "$file" | shasum -a 256 -c -
}
case "$1" in
windows)
  rustup target add x86_64-pc-windows-gnullvm
  cargo fetch --locked --target x86_64-pc-windows-gnullvm
  verified_download 'https://github.com/mstorsjo/llvm-mingw/releases/download/20261215/llvm-mingw-20261215-ucrt-macos-universal.tar.xz' .tools/mingw.tar.xz b4351e7d29b9b0a706802a29e9006b0c617e06608d8d781d521d463c783bf46c
  if [[ ! -x .tools/mingw/bin/x86_64-w64-mingw32-windres ]]; then
    mkdir -p .tools/mingw
    tar -xf .tools/mingw.tar.xz --strip-components=1 -C .tools/mingw
  fi
  ;;
linux)
  command -v cmake >/dev/null || { echo "CMake is required";exit 1; }
  rustup target add x86_64-unknown-linux-musl aarch64-unknown-linux-musl
  cargo fetch --locked --target aarch64-unknown-linux-musl --target x86_64-unknown-linux-musl
  if [[ ! -x .tools/zig/ziglang/zig ]];then
    python3 -m pip --disable-pip-version-check install --no-input --only-binary=:all: --no-deps --target .tools/zig --cache-dir .tools/pip-cache ziglang==0.14.1
  fi
  ;;
guest|guest-x64)
  if [[ "$1" == guest-x64 ]];then
    verified_download 'https://deb.debian.org/debian/pool/main/q/qemu/qemu-user_10.0.13+ds-0+deb13u1_arm64.deb' .tools/guest/qemu-user.deb c73711af02b97cd5e2667e735d9c06890c57165517110ca4e646c95a7083158d
  fi
  url=https://dl-cdn.alpinelinux.org/alpine/v3.25/releases/aarch64
  for file in alpine-virt-3.25.1-aarch64.iso alpine-minirootfs-3.25.1-aarch64.tar.gz;do
    if [[ "$file" == *.iso ]];then digest=cf1d3e11b10a910f56c09f5c72209f895ad568cc1bf05518958c3d1675bd4ebd
    else digest=ec3045bc27d4fdb0a6f4405f7f8a71058477832225c03f853f062e949d442964
    fi
    verified_download "$url/$file" ".tools/guest/$file" "$digest"
  done
  ;;
*) echo 'usage: scripts/bootstrap-cross.sh windows|linux|guest|guest-x64'; exit 1;;
esac
