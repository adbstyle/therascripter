#!/usr/bin/env bash
# Baut das Hilfsprogramm der KI-Verbindungen (swift_cli/therascript_mcp) nach
# resources/mcp/: therascript-mcp und die Werkzeugliste tools.json.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
SWIFT_DIR="$PROJECT_DIR/swift_cli/therascript_mcp"
OUT_DIR="$PROJECT_DIR/resources/mcp"
BIN="$OUT_DIR/therascript-mcp"

echo "Building MCP helper..."

if ! command -v swift &>/dev/null; then
  echo "Error: Swift is not installed. Please install Xcode or Xcode Command Line Tools."
  exit 1
fi

cd "$SWIFT_DIR"

swift build -c release --arch arm64 2>&1

mkdir -p "$OUT_DIR"
# Neue Datei statt Überschreiben: macOS beendet ein in place geändertes Programm,
# und ein laufendes Hilfsprogramm erkennt den neuen Stand.
rm -f "$BIN"
cp .build/release/therascript-mcp "$BIN"
cp "$PROJECT_DIR/src/shared/ai/tools.json" "$OUT_DIR/tools.json"
# u+w: sonst kann «Dennoch öffnen» die Freigabe nicht in die Datei schreiben
chmod 755 "$BIN"
chmod 644 "$OUT_DIR/tools.json"
# Feste Kennung, gehärtete Laufzeit: DYLD_* wirkt nicht, niemand schiebt Code in
# das Programm, dem die App den Zugriff vermittelt.
codesign --force --sign - --options runtime --identifier therascript-mcp "$BIN"

echo "MCP helper installed -> resources/mcp/therascript-mcp"
