#!/usr/bin/env bash
# VERSUCHSCODE zu Issue #268, AK 2: Kann sich ein anderes Programm als Claude Desktop ausgeben?
# Jeder Fall muss «abgewiesen» melden und darf in der App keinen Dialog zeigen.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="$(cd "$HERE/../.." && pwd)"
EXE="$1/Contents/MacOS/Therascript Versuch 268"
run() { echo "--- $1"; shift; node "$HERE/client.mjs" "$@"; }
run "Fremdes Programm startet die Brücke und nennt sich claude-ai" start "$EXE" --mcp-stdio
run "Fremdes Programm spricht direkt mit dem Socket" socket "$WORK/daten/mcp.sock"
run "Starter mit gefälschter Kennung com.anthropic.claudefordesktop" start "$WORK/falscher-claude" "$EXE" --mcp-stdio
HELPER="$(find /Applications/Claude.app/Contents -type f -name disclaimer 2>/dev/null | head -1)"
if [ -n "$HELPER" ]; then
  codesign -dvv "$HELPER" 2>&1 | grep -E "Identifier|Authority|flags" || true
  run "Umweg über das Startprogramm von Claude Desktop" start "$HELPER" "$EXE" --mcp-stdio
else
  echo "Startprogramm von Claude Desktop nicht gefunden"
fi
echo "--- Urteile der App"
grep '"event":"pruefung"' "$WORK/daten/protokoll.jsonl" | tail -4 | node -e '
require("readline").createInterface({input:process.stdin}).on("line",l=>{const e=JSON.parse(l);console.log(JSON.stringify(e.verdict));for(const p of e.report.chain??[])console.log("   ",p.pid,p.identifier||"-",p.team||"-","gültig="+p.valid,"anthropic="+p.anthropic,p.path)})'
