#!/bin/bash
# Install pinned tools inside this checkout, without modifying the login shell.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -sm)" == 'Darwin arm64' ]] || { echo 'This bootstrap targets Apple Silicon macOS.' >&2; exit 1; }
xcrun --find clang >/dev/null
mkdir -p .tools
source scripts/env.sh
tmp="$(mktemp -d "$PWD/.tools/install.XXXXXXXX")"
trap 'rm -rf "$tmp"' EXIT
download() {
  curl --proto '=https' --tlsv1.2 -fsSL --retry 3 "$1" -o "$tmp/$2"
  (cd "$tmp" && printf '%s  %s\n' "$3" "$2" | shasum -a 256 -c -)
}
if [[ ! -x .tools/node/bin/node ]]; then
  download 'https://nodejs.org/dist/v24.24.0/node-v24.24.0-darwin-arm64.tar.gz' node.tar.gz a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14
  tar -xzf "$tmp/node.tar.gz" -C "$tmp"
  mv "$tmp/node-v24.24.0-darwin-arm64" .tools/node
fi
if [[ ! -x "$CARGO_HOME/bin/rustup" ]]; then
  download 'https://static.rust-lang.org/rustup/archive/1.29.4/aarch64-apple-darwin/rustup-init' rustup-init 217d1f3386b158fa54c14e234bf59b060abfb955d511e2603e94ace0467796f8
  chmod +x "$tmp/rustup-init"
  "$tmp/rustup-init" -y --no-modify-path --profile minimal --default-toolchain none
fi
rustup set auto-self-update disable
rustup toolchain install 1.101.0 --profile minimal --component rustfmt,clippy --no-self-update
node --version
npm --version
rustc --version
cargo --version
if [[ -f package-lock.json ]]; then
  npm ci --no-fund --no-audit
fi
if [[ -f Cargo.lock ]]; then
  cargo fetch --locked --target aarch64-apple-darwin
fi
