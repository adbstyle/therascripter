#!/usr/bin/env bash
# VERSUCHSCODE zu Issue #268. Baut den Versuch neben dem normalen Arbeitsordner.
# Aufruf: bauen.sh <Therascript-Ordner> <Patch-Datei>
set -euo pipefail
MAIN="$(cd "$1" && pwd)"
PATCH="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"
WORK="$MAIN/.versuch-268"
SRC="$WORK/quelle"
BASE=597298feb89579daf254916f79183190545a4c7e
[ -e "$SRC" ] && { echo "Schon vorhanden: $SRC" >&2; exit 1; }
mkdir -p "$WORK"
git clone --quiet --no-hardlinks "$MAIN" "$SRC"
cd "$SRC"
git checkout --quiet "$BASE"
git apply --index "$PATCH"
# APFS-Kopien: sofort da, belegen keinen Platz, der Arbeitsordner bleibt unberührt
cp -Rc "$MAIN/node_modules" node_modules
mkdir -p resources python_sidecar
for dir in whisper llama crispasr bin; do rm -rf "resources/$dir"; cp -Rc "$MAIN/resources/$dir" "resources/$dir"; done
cp -Rc "$MAIN/python_sidecar/standalone" python_sidecar/standalone
swiftc -O -o resources/bin/caller-identity swift_cli/caller_identity/main.swift
clang -O2 -o "$WORK/falscher-claude" spike268/launcher.c
codesign --force --sign - --identifier com.anthropic.claudefordesktop "$WORK/falscher-claude"
SDKROOT="$(xcrun --show-sdk-path)"; export SDKROOT
CXXFLAGS="-isystem $SDKROOT/usr/include/c++/v1" npx electron-rebuild -f -w better-sqlite3
SPIKE_ROOT="$WORK/daten" npx electron-vite build --config electron.vite.spike268.config.ts
npx electron-builder --mac dir --config electron-builder.spike268.yml
APP="$SRC/dist-spike268/mac-arm64/Therascript Versuch 268.app"
ls "$APP/Contents/Resources"
codesign -dvvv -r- "$APP" 2>&1 | grep -E "Identifier|CDHash|designated|Signature"
codesign --verify --strict "$APP" && echo "FERTIG: $APP"
