#!/bin/bash
# Ad-hoc build for this Mac only. No upload, updater, distribution identity or notarization.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/env.sh
unset VITE_ADATOM_QA VITE_ADATOM_PORTABLE_QA ADATOM_TEST_HOME ADATOM_DIAGNOSTIC ADATOM_TEST_BACKUP ADATOM_QA_ALL_PAGES TAURI_CONFIG
export CARGO_BUILD_JOBS=5
npm run tauri -- build --bundles app >.tools/release.log 2>&1 || { tail -36 .tools/release.log | cut -c1-240;exit 1; }
tail -8 .tools/release.log
if grep -rilE 'QA OK first|ADATOM_DIAGNOSTIC|native UI selection|capture shelf' dist/assets;then echo 'Unexpected QA code'; exit 1;fi
app=target/release/bundle/macos/Adatom.app
plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist" | grep -x io.github.zergling900.adatom
file "$app/Contents/MacOS/adatom" "$app/Contents/MacOS/adatom-apple"
codesign --force --deep --sign - "$app"
codesign --verify --strict --deep --verbose=2 "$app"
if LC_ALL=C grep -aEq 'synthetic offline self-check|--adatom-fixture-window' "$app/Contents/MacOS/adatom";then
  echo "Unexpected test runner in production"
  exit 1
fi
cargo build --locked --release -p adatom-store -p adatom-station >.tools/release-cli.log 2>&1 || { tail -20 .tools/release-cli.log; exit 1; }
tail -4 .tools/release-cli.log
