#!/usr/bin/env bash
# Nimmt alle Bilder und Animationen der Landing Page in einem Lauf auf:
# App bauen, Demo-Rohdaten erzeugen, Demo-Instanz starten und einspielen, auf die Suche
# warten, stills/editor/pdf, mit Fake-Mikrofon neu starten, aufnahme, build-gifs.sh.
#
# Usage: scripts/website/capture-all.sh <work-dir>
#   <work-dir>/assets  Rohdaten        <work-dir>/demo  Demo-Instanz
#   <work-dir>/cap     Aufnahmen
# Ein zweiter Lauf mit demselben Ordner behält Rohdaten und eingespielte Demo und
# nimmt nur neu auf.
#
# Umgebung: STEPS="stills editor pdf aufnahme gifs" (Auswahl), SKIP_BUILD=1,
#           ALLOW_NO_SEARCH_MODEL=1, dazu DEMO_RUNTIME, DEMO_ELECTRON und CHROME.
set -euo pipefail
W="${1:?Usage: capture-all.sh <work-dir>}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
HERE="$ROOT/scripts/website"
mkdir -p "$W"
W="$(cd "$W" && pwd)"
ASSETS="$W/assets"
SB="$W/demo"
CAP="$W/cap"
DB="$SB/home/.therascript/data/therascript.db"
STEPS=" ${STEPS:-stills editor pdf aufnahme gifs} "
export CDP_PORT=9224

step() { case "$STEPS" in *" $1 "*) return 0 ;; *) return 1 ;; esac; }
loaded() { [ -f "$W/demo.geladen" ] && [ -f "$DB" ]; }
port_answers() { curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$CDP_PORT/json"; }

# Fehlende Programme zeigen sich sonst erst nach Minuten
need() {
  for tool in "$@"; do
    command -v "$tool" > /dev/null || { echo "Programm fehlt: $tool"; exit 1; }
  done
}
need node curl sqlite3
[ -f "$ASSETS/.fertig" ] || need ffmpeg magick zip say qlmanage
if step gifs; then need ffmpeg cwebp; fi

# Beendet nur die selbst gestartete Instanz: per PID, und nur solange unter der PID
# noch das Programm mit diesem Demo-Ordner läuft.
PID=""
stop_instance() {
  [ -n "$PID" ] || return 0
  if ps -ww -p "$PID" -o command= 2> /dev/null | grep -qF -- "$SB/app"; then
    kill "$PID" 2> /dev/null || true
    for _ in $(seq 60); do
      kill -0 "$PID" 2> /dev/null || break
      sleep 0.5
    done
    if kill -0 "$PID" 2> /dev/null; then kill -9 "$PID" 2> /dev/null || true; fi
  fi
  PID=""
  for _ in $(seq 20); do
    port_answers || return 0
    sleep 0.5
  done
}
trap stop_instance EXIT
trap 'exit 130' INT TERM

start_instance() {
  if port_answers; then
    echo "Auf CDP-Port $CDP_PORT läuft schon eine Instanz. Zuerst beenden."
    exit 1
  fi
  # Einstellungen neu schreiben: Startzustand und Version des aktuellen Standes
  rm -f "$SB/userData/settings.json" "$SB/app.pid"
  "$HERE/demo/start-demo-instance.sh" "$SB" "$@"
  PID="$(cat "$SB/app.pid")"
  for _ in $(seq 120); do
    if curl -s --max-time 2 "http://127.0.0.1:$CDP_PORT/json" | grep -q '"page"'; then break; fi
    kill -0 "$PID" 2> /dev/null || { echo "Die App ist beendet, siehe $SB/app.log"; exit 1; }
    sleep 0.5
  done
  node "$HERE/demo/wait.mjs" app
}

if [ -z "${SKIP_BUILD:-}" ]; then
  (cd "$ROOT" && npm run build)
fi

if [ ! -f "$ASSETS/.fertig" ]; then
  node "$HERE/demo/build-demo-assets.mjs" "$ASSETS"
  touch "$ASSETS/.fertig"
fi

if ! loaded || step stills || step editor || step pdf; then
  if ! loaded; then
    # Halb eingespielte Demo verwerfen: load-demo.mjs braucht eine leere Instanz
    if [ -e "$SB" ]; then
      [ -f "$SB/.capture-all" ] || { echo "$SB stammt nicht von diesem Skript"; exit 1; }
      rm -rf "$SB"
    fi
    rm -f "$W/demo.geladen"
    mkdir -p "$SB"
    touch "$SB/.capture-all"
  fi
  start_instance
  if ! loaded; then
    node "$HERE/demo/load-demo.mjs" "$ASSETS" --db "$DB"
    touch "$W/demo.geladen"
  fi
  if step stills; then
    node "$HERE/demo/wait.mjs" search "$DB"
    node "$HERE/capture.mjs" stills "$CAP"
  fi
  if step editor; then node "$HERE/capture.mjs" editor "$CAP"; fi
  if step pdf; then node "$HERE/capture.mjs" pdf "$CAP" "$ASSETS/bericht-scan.pdf"; fi
  stop_instance
fi

if step aufnahme; then
  start_instance --fake-mic "$ASSETS/aufnahme-animation.wav"
  node "$HERE/capture.mjs" aufnahme "$CAP"
  stop_instance
fi

if step gifs; then "$HERE/build-gifs.sh" "$CAP"; fi
echo "Fertig: $CAP"
