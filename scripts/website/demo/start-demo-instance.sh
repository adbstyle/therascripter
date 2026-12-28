#!/usr/bin/env bash
# Startet eine eigene TheraScript-Instanz für die Demo-Sitzung (Epic #172), getrennt
# von den echten Daten: eigener Daten-Ordner (statt ~/.therascript) und eigener
# Settings-Ordner, CDP auf Port 9224. Läuft aus dem gebauten Stand dieses Checkouts
# (npm run build), mit dessen resources/ und python_sidecar/.
#
# Usage: scripts/website/demo/start-demo-instance.sh <sandbox-dir> [--fake-mic <wav>]
# Umgebung: DEMO_RUNTIME=<checkout mit resources/ und python_sidecar/venv> (zweiter
#           Worktree), DEMO_ELECTRON=<programm> (statt Electron.app aus node_modules).
#
# - Beim ersten Aufruf werden die Modelle aus ~/.therascript/models per APFS-Klon
#   (cp -c, kein zusätzlicher Platz) in die Sandbox kopiert.
# - --fake-mic ersetzt das Mikrofon durch eine WAV-Datei (Chromium-Fake-Device,
#   in Schleife; jede Aufnahme beginnt am Dateianfang) — für die Aufnahme-Animation.
#
# Warum nicht einfach HOME umbiegen: Electron löst app.getPath('home') auf macOS
# nicht über $HOME auf, die gepackte App schrieb so in die echten Daten. Der Wrapper
# setzt die Pfade deshalb per app.setPath, bevor der Main-Prozess startet.
set -euo pipefail
SB="${1:?Usage: start-demo-instance.sh <sandbox-dir> [--fake-mic <wav>]}"
shift
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
# Verdeckte Fenster drosselt Chromium sonst: Eingaben und Screencast-Bilder kommen
# dann nur alle paar Sekunden an (capture.mjs läuft, während man weiterarbeitet).
EXTRA=(--disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling)
if [ "${1:-}" = "--fake-mic" ]; then
  # Der Audio-Service läuft sonst in einem Sandbox-Prozess, der die WAV nicht lesen darf
  # (Ergebnis: stumme Aufnahme ohne Fehlermeldung).
  EXTRA+=(--use-fake-ui-for-media-stream --use-fake-device-for-media-stream "--use-file-for-fake-audio-capture=${2:?wav fehlt}"
    --disable-features=AudioServiceOutOfProcess,AudioServiceSandbox)
fi

[ -f "$ROOT/out/main/index.js" ] || { echo "Zuerst npm run build"; exit 1; }
mkdir -p "$SB/home/.therascript" "$SB/userData" "$SB/app"
if [ ! -d "$SB/home/.therascript/models" ]; then
  cp -c -R "$HOME/.therascript/models" "$SB/home/.therascript/models"
fi
# Gebaute Programme und Python-Umgebung fehlen in einem zweiten Worktree (gitignored):
# DEMO_RUNTIME nennt den Checkout, der sie hat. Die Python-Skripte bleiben die von hier.
RUNTIME="${DEMO_RUNTIME:-$ROOT}"
ln -sfn "$RUNTIME/resources" "$SB/app/resources"
if [ "$RUNTIME" = "$ROOT" ]; then
  ln -sfn "$ROOT/python_sidecar" "$SB/app/python_sidecar"
else
  mkdir -p "$SB/app/python_sidecar"
  for f in "$ROOT/python_sidecar/"*.py; do ln -sfn "$f" "$SB/app/python_sidecar/"; done
  for d in venv standalone; do
    [ -d "$RUNTIME/python_sidecar/$d" ] && ln -sfn "$RUNTIME/python_sidecar/$d" "$SB/app/python_sidecar/$d"
  done
fi
node -e '
  const p = require(process.argv[1] + "/package.json")
  require("fs").writeFileSync(process.argv[2] + "/package.json",
    JSON.stringify({ name: p.name, productName: p.productName, version: p.version, main: "main.cjs" }))
' "$ROOT" "$SB/app"
cat > "$SB/app/main.cjs" <<EOF
// Demo-Instanz: Daten- und Settings-Pfade in die Sandbox, dann der echte Main-Prozess.
const { app } = require('electron')
app.setPath('home', '$SB/home')
app.setPath('userData', '$SB/userData')
require('$ROOT/out/main/index.js')
EOF

# Startzustand: eingerichtete Installation der aktuellen Version (write-settings.ts).
if [ ! -f "$SB/userData/settings.json" ]; then
  "$ROOT/node_modules/.bin/tsx" "$ROOT/scripts/website/demo/write-settings.ts" \
    "$SB/userData/settings.json" "$SB/home/.therascript/models"
fi

# Minimal-Env wie beim Start aus dem Finder (keine Homebrew-/HF-Variablen der Shell).
env -i HOME="$HOME" USER="${USER:-$(id -un)}" LOGNAME="${USER:-$(id -un)}" SHELL=/bin/zsh PATH=/usr/bin:/bin:/usr/sbin:/sbin \
  TMPDIR="${TMPDIR:-/tmp}" LANG=de_CH.UTF-8 \
  "${DEMO_ELECTRON:-$ROOT/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron}" "$SB/app" \
  --remote-debugging-port=9224 "${EXTRA[@]}" > "$SB/app.log" 2>&1 &
echo $! > "$SB/app.pid"
echo "Demo-Instanz gestartet (PID $!), Log: $SB/app.log, CDP-Port 9224"
