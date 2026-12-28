#!/usr/bin/env bash
#
# Pre-Release-Verifikation über alle Bundle-Bausteine:
#   1. whisper/llama-Bundles self-contained (keine /opt/homebrew-Refs,
#      keine Dylib-Duplikate, alle @rpath-Refs auflösbar); crispasr statisch
#      (nur System-Bibliotheken, arm64, minos 14.0, BUILD_INFO gleich Pin)
#   2. Python-Sidecar geprunt (kein __pycache__/torch-include/pip) und ohne
#      absolute LC_LOAD-Refs auf /opt/homebrew oder /Users
#   3. vision-ocr ohne /opt/homebrew-Refs; therascript-mcp (KI-Verbindungen)
#      nur System-Bibliotheken, arm64, feste Kennung, gehärtete Laufzeit,
#      tools.json gleich src/shared/ai/tools.json
#   4. LC_RPATH-Einträge nur @loader_path/@executable_path-relativ
#   5. app.asar (falls gepackt): keine Secret-/Ballast-Leaks, Runtime-Deps
#      vorhanden, Resolve-Gate via verify-asar-resolves.mjs
#   6. Owner-Write-Bit (u+w) auf jedem gebundelten Pfad — auf read-only
#      kopierte Homebrew-Mach-Os kann «Dennoch öffnen» die Freigabe nicht
#      schreiben (Quarantäne bleibt → Gatekeeper killt das Binary per SIGKILL)
#   7. (nur --app) Signatur: Designated Requirement `identifier "<bundle-id>"`
#      auf App und Helpern, gültiges Siegel, deutscher Mikrofon-Prüftext
#
# Usage:
#   ./scripts/verify-bundles.sh                  # prüft den Repo-Staging-Tree
#   ./scripts/verify-bundles.sh --app <pfad>     # prüft die GEPACKTE .app
#                                                #   (dist/mac-arm64/Therascript.app)
#   ./scripts/verify-bundles.sh --app <pfad> --smoke
#                                                # zusätzlich Runtime-Smoke-Tests
#                                                #   (scripts/smoke-packaged.sh)
#   ... --smoke --require-search                 # reicht --require-search an den
#                                                #   Smoke durch (fehlendes Suchmodell = Fehler)
#   ... --smoke --require-asr                    # ebenso für das Cohere-Modell (crispasr e2e)
#
# --app schliesst die Lücke "Staging geprüft, .app geshippt": electron-builder
# könnte Dateien droppen oder beim Re-Sign beschädigen — geprüft wird, was
# tatsächlich im Bundle liegt.
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

APP_PATH=""
RUN_SMOKE=false
SMOKE_EXTRA=()
while [ $# -gt 0 ]; do
  case "$1" in
    --app)
      if [ $# -lt 2 ]; then echo "FEHLER: --app braucht einen Pfad" >&2; exit 2; fi
      APP_PATH="$2"; shift 2 ;;
    --smoke) RUN_SMOKE=true; shift ;;
    --require-search) SMOKE_EXTRA+=(--require-search); shift ;;
    --require-asr) SMOKE_EXTRA+=(--require-asr); shift ;;
    *) echo "FEHLER: unbekannte Option: $1" >&2; exit 2 ;;
  esac
done

if [ -n "$APP_PATH" ] && [ ! -d "$APP_PATH/Contents/Resources" ]; then
  echo "FEHLER: $APP_PATH ist keine .app (Contents/Resources fehlt)" >&2
  exit 2
fi

FAIL=0

check_no_homebrew_refs() {
  local label="$1"; shift
  local found
  found=$(otool -L "$@" 2>/dev/null | grep -E '^\s+/opt/homebrew' || true)
  if [ -n "$found" ]; then
    echo "FAIL [$label]: absolute /opt/homebrew references in:" >&2
    echo "$found" >&2
    FAIL=1
  else
    echo "ok   [$label]: zero /opt/homebrew references"
  fi
}

check_file_present() {
  local label="$1"; local path="$2"
  if [ ! -f "$path" ]; then
    echo "FAIL [$label]: missing $path" >&2
    FAIL=1
  else
    echo "ok   [$label]: $path"
  fi
}

# LC_RPATH-Gate: absolute rpath-Einträge unter /opt/homebrew oder /Users lösen
# @rpath-Refs auf dem Dev-Mac auf und maskieren fehlende Bundle-Dateien —
# otool -L zeigt sie nicht (nur die Dependency-Pfade), darum eigener Check.
check_rpaths_relative() {
  local label="$1"; shift
  local bad
  # `|| true`: ein otool-Fehler (fehlende/korrupte Datei) darf unter pipefail
  # nicht die Zuweisung failen lassen — set -e würde sonst das ganze Script
  # ohne FAIL-Zeile killen; fehlende Dateien melden die Presence-Checks.
  bad=$(otool -l "$@" 2>/dev/null | awk '
    $1 == "cmd" { cmd=$2 }
    $1 == "path" && cmd == "LC_RPATH" && ($2 ~ /^\/opt\/homebrew/ || $2 ~ /^\/Users\//) { print $2 }
  ' | sort -u || true)
  if [ -n "$bad" ]; then
    echo "FAIL [$label]: absolute LC_RPATH entries (masken Bundle-Fehler auf Dev-Macs):" >&2
    echo "$bad" >&2
    FAIL=1
  else
    echo "ok   [$label]: no absolute LC_RPATH entries"
  fi
}

if [ -n "$APP_PATH" ]; then
  RES="$APP_PATH/Contents/Resources"
  WHISPER_BIN="$RES/whisper/bin/whisper-cli"
  WHISPER_LIB="$RES/whisper/lib"
  LLAMA_BIN="$RES/llama/bin/llama-cli"
  LLAMA_BIN_DIR="$RES/llama/bin"
  LLAMA_LIB="$RES/llama/lib"
  CRISPASR_DIR="$RES/crispasr"
  SIDECAR="$RES/ml_sidecar/standalone"
  SIDECAR_SCRIPTS="$RES/ml_sidecar"
  VISION_OCR="$RES/bin/vision-ocr"
  MCP_DIR="$RES/mcp"
  ASAR="$RES/app.asar"
  echo "Prüfe gepackte App: $APP_PATH"
else
  WHISPER_BIN="$REPO_ROOT/resources/whisper/bin/whisper-cli"
  WHISPER_LIB="$REPO_ROOT/resources/whisper/lib"
  LLAMA_BIN="$REPO_ROOT/resources/llama/bin/llama-cli"
  LLAMA_BIN_DIR="$REPO_ROOT/resources/llama/bin"
  LLAMA_LIB="$REPO_ROOT/resources/llama/lib"
  CRISPASR_DIR="$REPO_ROOT/resources/crispasr"
  SIDECAR="$REPO_ROOT/python_sidecar/standalone"
  SIDECAR_SCRIPTS="$REPO_ROOT/python_sidecar"
  VISION_OCR="$REPO_ROOT/resources/bin/vision-ocr"
  MCP_DIR="$REPO_ROOT/resources/mcp"
  ASAR="$REPO_ROOT/dist/mac-arm64/Therascript.app/Contents/Resources/app.asar"
fi

echo "=== whisper bundle ==="
check_file_present 'whisper-cli'        "$WHISPER_BIN"
check_file_present 'libwhisper.1.dylib' "$WHISPER_LIB/libwhisper.1.dylib"
check_file_present 'libggml.0.dylib'    "$WHISPER_LIB/libggml.0.dylib"
check_no_homebrew_refs 'whisper bundle' "$WHISPER_BIN" "$WHISPER_LIB/"*.dylib

echo ""
echo "=== llama bundle ==="
check_file_present 'llama-cli'              "$LLAMA_BIN"
check_file_present 'libllama.0.dylib'       "$LLAMA_LIB/libllama.0.dylib"
check_file_present 'libggml.0.dylib'        "$LLAMA_LIB/libggml.0.dylib"
check_file_present 'libssl.3.dylib'         "$LLAMA_LIB/libssl.3.dylib"
check_file_present 'libcrypto.3.dylib'      "$LLAMA_LIB/libcrypto.3.dylib"
check_file_present 'libomp.dylib'           "$LLAMA_LIB/libomp.dylib"
check_file_present 'libggml-metal.so'       "$LLAMA_BIN_DIR/libggml-metal.so"
check_file_present 'libggml-blas.so'        "$LLAMA_BIN_DIR/libggml-blas.so"
# At least one CPU backend variant must be present (apple_m1/m2_m3/m4 cover
# all current Apple Silicon Macs).
# Plugins MÜSSEN neben der Executable liegen (bin/): ggml scannt das
# Executable-Verzeichnis; lib/ wird NICHT gescannt und GGML_BACKEND_PATH ist
# kein Suchverzeichnis. Plugins in lib/ = Summarization auf Endnutzer-Macs tot.
if ! ls "$LLAMA_BIN_DIR/"libggml-cpu-apple_*.so >/dev/null 2>&1; then
  echo "FAIL [llama]: no libggml-cpu-apple_*.so backend plugin in $LLAMA_BIN_DIR/ (neben der Executable!)" >&2
  FAIL=1
else
  echo "ok   [llama]: libggml-cpu-apple_*.so plugin present in bin/ ($(ls "$LLAMA_BIN_DIR/"libggml-cpu-apple_*.so | wc -l | tr -d ' ') variant(s))"
fi
check_no_homebrew_refs 'llama bundle' \
  "$LLAMA_BIN" \
  "$LLAMA_LIB/"*.dylib \
  "$LLAMA_BIN_DIR/"*.so

# Duplicate-variant guard: Homebrew ships each dylib under three names; only
# the single-major install names (lib*.N.dylib) are ever loaded. setup-llama.sh
# prunes the rest — fail if a re-run regressed that (~16 MB dead weight).
dupes=$(ls "$LLAMA_LIB"/lib{llama,llama-common,mtmd,ggml,ggml-base}.dylib \
  "$LLAMA_LIB"/lib*.*.*.*.dylib 2>/dev/null || true)
if [ -n "$dupes" ]; then
  echo "FAIL [llama]: unreferenced dylib name variants present (re-run setup-llama.sh):" >&2
  echo "$dupes" >&2
  FAIL=1
else
  echo "ok   [llama]: no duplicate dylib name variants"
fi

# Every @rpath reference in the llama bundle must resolve to a shipped file.
# `|| true` im Loop-Body: ein otool-Fehler (fehlende Datei) darf unter
# set -e/pipefail nicht die ganze Substitution killen (Presence-Checks melden
# fehlende Dateien separat).
unresolved="$(
  for macho in "$LLAMA_BIN" "$LLAMA_LIB"/*.dylib "$LLAMA_BIN_DIR"/*.so; do
    otool -L "$macho" 2>/dev/null | awk -v self="$(basename "$macho")" \
      '$1 ~ /^@rpath\// { sub(/^@rpath\//, "", $1); if ($1 != self) print $1 }' || true
  done | sort -u | while read -r dep; do
    if [ ! -f "$LLAMA_LIB/$dep" ]; then echo "$dep"; fi
  done
)"
if [ -n "$unresolved" ]; then
  echo "FAIL [llama]: @rpath references without a bundled file:" >&2
  echo "$unresolved" >&2
  FAIL=1
else
  echo "ok   [llama]: all @rpath references resolve inside the bundle"
fi

check_rpaths_relative 'whisper rpaths' "$WHISPER_BIN" "$WHISPER_LIB/"*.dylib
check_rpaths_relative 'llama rpaths'   "$LLAMA_BIN" "$LLAMA_LIB/"*.dylib "$LLAMA_BIN_DIR/"*.so

# Skip vs. FAIL: im Staging-Tree kann ein Bundle legitim "noch nicht gebaut"
# sein — in einer GEPACKTEN .app (--app) ist ein fehlender Baustein immer ein
# kaputtes Package (z. B. umbenanntes extraResources-Mapping) und muss das
# Release-Gate rot machen.
missing_bundle() {
  local label="$1" path="$2"
  if [ -n "$APP_PATH" ]; then
    echo "FAIL [$label]: fehlt in der gepackten App: $path (extraResources-Mapping prüfen)" >&2
    FAIL=1
  else
    echo "skip [$label]: $path not built"
  fi
}

echo ""
echo "=== crispasr bundle ==="
# Statisches Binary aus scripts/setup-crispasr.sh: keine eigenen Bibliotheken,
# kein ggml-Plugin-dlopen. Geprüft wird, dass es so geblieben ist und dass es
# genau der gepinnte Stand ist (ein anderer Stand ist ungemessen).
CRISPASR_BIN="$CRISPASR_DIR/bin/crispasr"
CRISPASR_INFO="$CRISPASR_DIR/BUILD_INFO"
if [ -f "$CRISPASR_BIN" ]; then
  check_file_present 'crispasr BUILD_INFO'   "$CRISPASR_INFO"
  check_file_present 'crispasr LICENSES.txt' "$CRISPASR_DIR/LICENSES.txt"
  # Gleicher Text wie auf der Seite «Über» — setup-crispasr.sh kopiert ihn nur
  # beim Bauen; eine spätere Änderung am Repo-Text käme sonst nie ins Paket.
  if [ -f "$CRISPASR_DIR/LICENSES.txt" ] && ! cmp -s "$CRISPASR_DIR/LICENSES.txt" \
    "$REPO_ROOT/src/renderer/src/assets/licenses/crispasr.txt"; then
    echo "FAIL [crispasr]: LICENSES.txt weicht von src/renderer/src/assets/licenses/crispasr.txt ab — scripts/setup-crispasr.sh neu laufen lassen" >&2
    FAIL=1
  fi

  # Nur macOS-eigene Bibliotheken — strenger als check_no_homebrew_refs:
  # auch /usr/local oder ein Build-Pfad unter /Users fehlt beim Endnutzer.
  foreign=$(otool -L "$CRISPASR_BIN" 2>/dev/null | tail -n +2 | awk '{ print $1 }' \
    | grep -vE '^(/System/Library/|/usr/lib/)' || true)
  if [ -n "$foreign" ]; then
    echo "FAIL [crispasr]: lädt Bibliotheken ausserhalb von macOS:" >&2
    echo "$foreign" >&2
    FAIL=1
  else
    echo "ok   [crispasr]: nur System-Bibliotheken"
  fi

  rpath_count=$(otool -l "$CRISPASR_BIN" 2>/dev/null | grep -c 'cmd LC_RPATH' || true)
  if [ "$rpath_count" != '0' ]; then
    echo "FAIL [crispasr]: $rpath_count LC_RPATH-Einträge (statisches Binary braucht keinen)" >&2
    FAIL=1
  else
    echo "ok   [crispasr]: kein LC_RPATH"
  fi

  archs=$(lipo -archs "$CRISPASR_BIN" 2>/dev/null || true)
  minos=$(vtool -show-build "$CRISPASR_BIN" 2>/dev/null | awk '$1 == "minos" { print $2 }' || true)
  if [ "$archs" != 'arm64' ] || [ "$minos" != '14.0' ]; then
    echo "FAIL [crispasr]: Architektur '$archs' / minos '$minos' (erwartet arm64 / 14.0)" >&2
    FAIL=1
  else
    echo "ok   [crispasr]: arm64, minos 14.0"
  fi

  if ! codesign --verify --strict "$CRISPASR_BIN" 2>/dev/null; then
    echo "FAIL [crispasr]: Signatur ungültig" >&2
    FAIL=1
  else
    echo "ok   [crispasr]: Signatur gültig"
  fi

  # Pin aus setup-crispasr.sh gegen BUILD_INFO, sha256 gegen das Binary.
  # afterPack.js signiert die Werkzeuge unter Resources nicht neu — die
  # Prüfsumme gilt deshalb auch in der gepackten App.
  pin_tag=$(sed -n "s/^CRISPASR_TAG='\(.*\)'$/\1/p" "$SCRIPT_DIR/setup-crispasr.sh")
  pin_commit=$(sed -n "s/^CRISPASR_COMMIT='\(.*\)'$/\1/p" "$SCRIPT_DIR/setup-crispasr.sh")
  info_value() { sed -n "s/^$1=//p" "$CRISPASR_INFO" 2>/dev/null | head -1; }
  if [ -z "$pin_tag" ] || [ -z "$pin_commit" ]; then
    echo "FAIL [crispasr]: Pin in scripts/setup-crispasr.sh nicht lesbar" >&2
    FAIL=1
  elif [ "$(info_value crispasr_tag)" != "$pin_tag" ] \
    || [ "$(info_value crispasr_commit)" != "$pin_commit" ]; then
    echo "FAIL [crispasr]: BUILD_INFO ($(info_value crispasr_tag) $(info_value crispasr_commit)) passt nicht zum Pin ($pin_tag $pin_commit) — scripts/setup-crispasr.sh neu laufen lassen" >&2
    FAIL=1
  elif [ "$(info_value sha256)" != "$(shasum -a 256 "$CRISPASR_BIN" | awk '{ print $1 }')" ]; then
    echo "FAIL [crispasr]: sha256 des Binaries weicht von BUILD_INFO ab (verändert nach dem Build?)" >&2
    FAIL=1
  else
    echo "ok   [crispasr]: BUILD_INFO gleich Pin $pin_tag, sha256 stimmt"
  fi
else
  missing_bundle 'crispasr' "$CRISPASR_BIN"
fi

echo ""
echo "=== vision-ocr ==="
if [ -f "$VISION_OCR" ]; then
  check_no_homebrew_refs 'vision-ocr' "$VISION_OCR"
  check_rpaths_relative  'vision-ocr rpaths' "$VISION_OCR"
else
  missing_bundle 'vision-ocr' "$VISION_OCR"
fi

echo ""
echo "=== mcp helper ==="
# Hilfsprogramm der KI-Verbindungen (scripts/setup-mcp.sh). KI-Anwendungen
# starten es selbst; Kennung und gehärtete Laufzeit gehören zur Prüfung, mit
# der die App es wiedererkennt.
MCP_BIN="$MCP_DIR/therascript-mcp"
if [ -f "$MCP_BIN" ]; then
  if [ ! -x "$MCP_BIN" ]; then
    echo "FAIL [mcp]: nicht ausführbar: $MCP_BIN" >&2
    FAIL=1
  fi

  check_file_present 'mcp tools.json' "$MCP_DIR/tools.json"
  if [ -f "$MCP_DIR/tools.json" ] \
    && ! cmp -s "$MCP_DIR/tools.json" "$REPO_ROOT/src/shared/ai/tools.json"; then
    echo "FAIL [mcp]: tools.json weicht von src/shared/ai/tools.json ab — scripts/setup-mcp.sh neu laufen lassen" >&2
    FAIL=1
  fi

  foreign=$(otool -L "$MCP_BIN" 2>/dev/null | tail -n +2 | awk '{ print $1 }' \
    | grep -vE '^(/System/Library/|/usr/lib/)' || true)
  if [ -n "$foreign" ]; then
    echo "FAIL [mcp]: lädt Bibliotheken ausserhalb von macOS:" >&2
    echo "$foreign" >&2
    FAIL=1
  else
    echo "ok   [mcp]: nur System-Bibliotheken"
  fi
  check_rpaths_relative 'mcp rpaths' "$MCP_BIN"

  mcp_archs=$(lipo -archs "$MCP_BIN" 2>/dev/null || true)
  if [ "$mcp_archs" != 'arm64' ]; then
    echo "FAIL [mcp]: Architektur '$mcp_archs' (erwartet arm64)" >&2
    FAIL=1
  else
    echo "ok   [mcp]: arm64"
  fi

  mcp_sig=$(codesign -d --verbose=2 "$MCP_BIN" 2>&1 || true)
  if ! codesign --verify --strict "$MCP_BIN" 2>/dev/null \
    || ! grep -qx 'Identifier=therascript-mcp' <<<"$mcp_sig" \
    || ! grep -q 'flags=.*runtime' <<<"$mcp_sig"; then
    echo "FAIL [mcp]: Signatur ungültig, falsche Kennung oder ohne gehärtete Laufzeit" >&2
    FAIL=1
  else
    echo "ok   [mcp]: Kennung therascript-mcp, gehärtete Laufzeit"
  fi
else
  missing_bundle 'mcp' "$MCP_BIN"
fi

echo ""
echo "=== python sidecar ==="
if [ -d "$SIDECAR" ]; then
  SP="$SIDECAR/lib/python3.12/site-packages"
  check_file_present 'torch_shm_manager' "$SP/torch/bin/torch_shm_manager"
  for pruned in "$SP/torch/include" "$SP/pip" "$SP/setuptools"; do
    if [ -d "$pruned" ]; then
      echo "FAIL [sidecar]: build-time-only dir shipped: $pruned (re-run build-sidecar.sh)" >&2
      FAIL=1
    fi
  done
  pyc_dirs=$(find "$SIDECAR" -type d -name '__pycache__' -print -quit)
  if [ -n "$pyc_dirs" ]; then
    echo "FAIL [sidecar]: __pycache__ present (unpruned build): $pyc_dirs" >&2
    FAIL=1
  else
    echo "ok   [sidecar]: pruned (no __pycache__, no torch/include, no pip/setuptools)"
  fi

  # Mach-O-Scan über alle Sidecar-Binaries (~350 Dateien, gebatcht via xargs):
  # LC_LOAD-Refs auf /opt/homebrew oder /Users = harter Fehler (dyld würde auf
  # Endnutzer-Macs ins Leere laufen bzw. auf dem Dev-Mac still Homebrew laden).
  # LC_ID-Einträge mit solchen Pfaden sind nur die Eigenkennung der Dylib —
  # harmlos solange nichts sie über diesen Pfad LÄDT, darum Warning.
  # `|| true`: ein einzelner otool-Fehler (0-Byte-/korrupte .so) lässt xargs
  # mit 123 exiten — unter set -e/pipefail würde die Zuweisung das Script
  # ohne FAIL-Zeile killen (stderr ist verworfen).
  macho_scan=$( (find "$SIDECAR" -type f \( -name '*.dylib' -o -name '*.so' \) -print0; printf '%s\0' "$SIDECAR/bin/python3") \
    | xargs -0 otool -l 2>/dev/null | awk '
      /^\// && /:$/ { file=$0; sub(/:$/, "", file); next }
      $1 == "cmd" { cmd=$2; next }
      $1 == "name" && (cmd == "LC_LOAD_DYLIB" || cmd == "LC_LOAD_WEAK_DYLIB" || cmd == "LC_REEXPORT_DYLIB") \
        && ($2 ~ /^\/opt\/homebrew/ || $2 ~ /^\/Users\//) { print "LOAD\t" file "\t" $2 }
      $1 == "name" && cmd == "LC_ID_DYLIB" \
        && ($2 ~ /^\/opt\/homebrew/ || $2 ~ /^\/Users\//) { print "ID\t" file "\t" $2 }
    ' || true)
  bad_loads=$(printf '%s\n' "$macho_scan" | grep '^LOAD' || true)
  id_warns=$(printf '%s\n' "$macho_scan" | grep '^ID' || true)
  if [ -n "$bad_loads" ]; then
    echo "FAIL [sidecar]: LC_LOAD references to /opt/homebrew or /Users (broken on end-user Macs):" >&2
    echo "$bad_loads" >&2
    FAIL=1
  else
    echo "ok   [sidecar]: no LC_LOAD references to /opt/homebrew or /Users"
  fi
  if [ -n "$id_warns" ]; then
    echo "warn [sidecar]: LC_ID_DYLIB with absolute dev path (harmless unless loaded by that path):"
    echo "$id_warns"
  fi
else
  missing_bundle 'sidecar' "$SIDECAR"
fi

# Sidecar-Skripte: electron-builder kopiert jedes einzeln (extraResources) —
# ein vergessener Eintrag fällt sonst erst auf dem Endnutzer-Mac auf. Das
# Owner-Write-Bit prüft der Scan unten für die gepackte App; im Staging-Tree
# liegen die Skripte ausserhalb seiner Verzeichnisse, darum hier explizit.
echo ""
echo "=== sidecar scripts ==="
for script in diarize.py ner_service.py search_service.py torchcodec_shim.py \
  LICENSE-Apache-2.0.txt; do
  check_file_present "$script" "$SIDECAR_SCRIPTS/$script"
  if [ -f "$SIDECAR_SCRIPTS/$script" ] && [ -z "$(find "$SIDECAR_SCRIPTS/$script" -perm -u+w)" ]; then
    echo "FAIL [$script]: ohne Owner-Write-Bit — «Dennoch öffnen» kann keine Freigabe schreiben" >&2
    FAIL=1
  fi
done

# Owner-Write-Gate: Homebrew-Bottles shippen Mach-Os teils mit Modus 444/555
# und die Setup-Skripte übernehmen den Modus via `cp`. «Dennoch öffnen»
# (Systemeinstellungen → Datenschutz & Sicherheit) schreibt die Freigabe in
# jede Datei des Bundles (ADR-009); ohne u+w bleibt auf dieser Datei die
# unfreigegebene Quarantäne und Gatekeeper killt das Binary beim Spawn per
# SIGKILL, ohne stderr. Dieses Gate entscheidet damit, ob die Installation
# ohne Terminal funktioniert. Auf Dev-Macs unsichtbar: dort ist nie etwas
# quarantänisiert. afterPack.js
# chmod-t die gepackte App; dieser Check fängt Regressionen (und meldet im
# Staging-Tree frisch kopierte Bottles direkt nach einem Setup-Skript-Lauf).
echo ""
echo "=== owner-write bit («Dennoch öffnen» auf Endnutzer-Macs) ==="
if [ -n "$APP_PATH" ]; then
  PERM_SCAN_DIRS=("$APP_PATH")
else
  PERM_SCAN_DIRS=()
  for d in "$REPO_ROOT/resources" "$SIDECAR"; do
    [ -d "$d" ] && PERM_SCAN_DIRS+=("$d")
  done
fi
# `|| true`: head beendet nach 20 Zeilen und schickt find unter pipefail ein
# SIGPIPE — die Zuweisung darf davon nicht failen.
readonly_files=$( { [ ${#PERM_SCAN_DIRS[@]} -gt 0 ] && find "${PERM_SCAN_DIRS[@]}" ! -perm -u+w -print | head -20; } 2>/dev/null || true)
if [ -n "$readonly_files" ]; then
  echo "FAIL [perms]: Pfade ohne Owner-Write-Bit — «Dennoch öffnen» kann dort keine Freigabe schreiben, Quarantäne bleibt (max. 20 gezeigt):" >&2
  echo "$readonly_files" >&2
  FAIL=1
else
  echo "ok   [perms]: alle Pfade owner-writable"
fi

# asar hygiene: only meaningful after `npm run package`. The old blacklist
# leaked swift_cli/.build (271 MB), website/ and the .env (R2 credentials!)
# into the shipped archive — never again.
#
# WICHTIG — Grenze dieses Checks: hier stehen nur SECRET-/BALLAST-Leaks
# (Dinge, die NICHT ins Archiv gehören). Eine Präsenzliste über Top-Level-
# Ordner kann NICHT prüfen, ob jede Runtime-Dependency auflösbar ist — genau
# daran ist der PDF-Import gestorben (fehlendes @napi-rs/canvas ⇒ pdfjs nicht
# importierbar), während dieser Check grün war. Diese Eigenschaft prüft
# `scripts/verify-asar-resolves.mjs` (wird unten aufgerufen). Absichtlich
# NICHT auf der forbidden-Liste: @napi-rs — ob es fehlen DARF, entscheidet
# das Resolve-Gate samt dokumentierter Allowlist, nicht ein Pfad-Verbot hier.
echo ""
echo "=== app.asar (if packaged) ==="
if [ -f "$ASAR" ]; then
  asar_list="$(npx --yes @electron/asar list "$ASAR" 2>/dev/null)"
  ASAR_FAIL=0
  # Herestrings statt `echo | grep -q`: grep -q beendet beim ersten Match und
  # schickt echo unter pipefail ein SIGPIPE — der Check würde flaky failen.
  for forbidden in '/swift_cli' '/.env' '/website' '/src'; do
    if grep -q "^$forbidden" <<<"$asar_list"; then
      echo "FAIL [asar]: forbidden path in app.asar: $forbidden" >&2
      ASAR_FAIL=1
    fi
  done
  # Privater Signaturschlüssel der Update-Beschreibung (Issue #163, AK 7):
  # liegt im Schlüsselbund bzw. offline. Weder Schlüsseldateien noch
  # Schlüsselmaterial dürfen ins Paket — sonst kann jeder Updates fälschen.
  # Dateinamen bewusst eng (.pem, update-signing): ein .key-Muster träfe
  # harmlose Testzertifikate aus Abhängigkeiten. Schlüsselmaterial selbst
  # findet die Inhaltsprüfung darunter.
  if grep -qiE '\.pem$|update-signing' <<<"$asar_list"; then
    echo "FAIL [asar]: Schlüsseldatei in app.asar: $(grep -iE '\.pem$|update-signing' <<<"$asar_list" | head -3 | tr '\n' ' ')" >&2
    ASAR_FAIL=1
  fi
  if LC_ALL=C grep -aqE 'PRIVATE KEY|RESERVESCHL' "$ASAR"; then
    echo "FAIL [asar]: app.asar enthält privates Schlüsselmaterial" >&2
    ASAR_FAIL=1
  fi
  for required in '/out/main/index.js' '/package.json' '/node_modules/better-sqlite3' '/node_modules/pdfjs-dist' '/node_modules/zod'; do
    if ! grep -q "^$required" <<<"$asar_list"; then
      echo "FAIL [asar]: required path missing from app.asar: $required" >&2
      ASAR_FAIL=1
    fi
  done
  if [ $ASAR_FAIL -eq 0 ]; then
    echo "ok   [asar]: no secret/ballast leaks, all top-level runtime deps present"
  else
    FAIL=1
  fi

  # Der eigentliche Beweis: löst jeder Runtime-Specifier im Bundle auf?
  echo ""
  echo "=== asar resolve gate ==="
  if node "$SCRIPT_DIR/verify-asar-resolves.mjs" "$ASAR"; then
    :
  else
    FAIL=1
  fi
else
  missing_bundle 'asar' "$ASAR"
fi

# Signatur (ADR-009, Issue #161): Haupt-App und Helper brauchen die explizite
# Designated Requirement `designated => identifier "<bundle-id>"`. Mit der
# ad-hoc-Default-Requirement (`cdhash H"…"`) verliert jedes Update die
# Mikrofon-Berechtigung — still, erst die
# Nutzer:in merkt es. afterPack.js signiert so; dieser Check fängt einen
# Rückfall (z. B. ein flipFuses-Update, das danach erneut signiert).
if [ -n "$APP_PATH" ]; then
  echo ""
  echo "=== signature (designated requirement, Info.plist) ==="
  SIG_FAIL=0
  sig_bundles=("$APP_PATH")
  for helper in "$APP_PATH"/Contents/Frameworks/*.app; do
    [ -d "$helper" ] && sig_bundles+=("$helper")
  done
  for bundle in "${sig_bundles[@]}"; do
    bundle_id=$(plutil -extract CFBundleIdentifier raw "$bundle/Contents/Info.plist" 2>/dev/null || true)
    # Eine implizite Requirement druckt codesign auskommentiert
    # (`# designated => cdhash H"…"`) — mit ausgeben, aber nie als gültig werten.
    requirement=$(codesign -d -r- "$bundle" 2>&1 | grep 'designated =>' || true)
    if [ "$requirement" != "designated => identifier \"$bundle_id\"" ]; then
      echo "FAIL [sig]: $(basename "$bundle"): erwartet designated => identifier \"$bundle_id\", ist: ${requirement:-<keine>}" >&2
      SIG_FAIL=1
    fi
  done
  if ! seal_out=$(codesign --verify --deep --strict "$APP_PATH" 2>&1); then
    echo "FAIL [sig]: codesign --verify --deep --strict schlägt fehl:" >&2
    echo "$seal_out" >&2
    SIG_FAIL=1
  fi
  mic_usage=$(plutil -extract NSMicrophoneUsageDescription raw "$APP_PATH/Contents/Info.plist" 2>/dev/null || true)
  if [[ "$mic_usage" != Therascript* ]]; then
    echo "FAIL [sig]: NSMicrophoneUsageDescription ist nicht der deutsche Prüftext: ${mic_usage:-<fehlt>}" >&2
    SIG_FAIL=1
  fi
  if [ $SIG_FAIL -eq 0 ]; then
    echo "ok   [sig]: ${#sig_bundles[@]} Bundles mit stabiler Designated Requirement, Siegel gültig, deutscher Mikrofon-Prüftext"
  else
    FAIL=1
  fi

  # Fensterknöpfe und -ecken in aktueller Grösse (build-scripts/windowStyle.js)
  window_sdk=$(otool -l "$APP_PATH/Contents/MacOS/$(basename "$APP_PATH" .app)" 2>/dev/null |
    awk '/LC_BUILD_VERSION/ { found = 1 } found && $1 == "sdk" { print $2; exit }' || true)
  if [ "${window_sdk%%.*}" -ge 26 ] 2>/dev/null; then
    echo "ok   [window style]: SDK $window_sdk"
  else
    echo "FAIL [window style]: SDK-Version des Programms muss mindestens 26 sein, ist: ${window_sdk:-<nicht lesbar>}" >&2
    FAIL=1
  fi

  # Mit EnableCookieEncryption fragt macOS nach jedem Update nach dem
  # Mac-Passwort («Therascript Safe Storage», siehe afterPack.js). Verlangt
  # wird die Zeile «is Disabled»: Lässt sich die Fuse nicht lesen, ist das rot.
  echo ""
  echo "=== electron fuses ==="
  # Farbcodes stünden mitten in der Zeile (z. B. bei gesetztem FORCE_COLOR).
  fuses_out=$(env -u FORCE_COLOR NO_COLOR=1 npx --yes @electron/fuses read --app "$APP_PATH" 2>&1 |
    sed $'s/\x1b\\[[0-9;]*m//g' || true)
  if grep -q 'EnableCookieEncryption is Disabled' <<<"$fuses_out"; then
    echo "ok   [fuses]: EnableCookieEncryption aus — kein Schlüsselbund-Zugriff beim Start"
  else
    echo "FAIL [fuses]: EnableCookieEncryption muss aus sein, ist: $(grep 'EnableCookieEncryption' <<<"$fuses_out" || echo '<nicht lesbar>')" >&2
    FAIL=1
  fi
fi

echo ""
if [ $FAIL -ne 0 ]; then
  echo "VERIFY FAILED — mindestens ein Bundle-Check rot (Details oben). Das DMG würde auf Endnutzer-Macs fehlerhaft laufen." >&2
  exit 1
fi
echo "VERIFY OK — bundles are self-contained."

# Runtime-Smoke: führt die gebundelten Tools in einer Homebrew-freien Sandbox
# tatsächlich AUS (der ggml-Plugin-dlopen ist statisch unsichtbar — otool kann
# ihn nicht prüfen, nur ein echter Backend-Load).
if [ "$RUN_SMOKE" = true ]; then
  echo ""
  echo "=== runtime smoke (sandboxed) ==="
  if [ -n "$APP_PATH" ]; then
    "$SCRIPT_DIR/smoke-packaged.sh" --app "$APP_PATH" ${SMOKE_EXTRA[@]+"${SMOKE_EXTRA[@]}"}
  else
    "$SCRIPT_DIR/smoke-packaged.sh" --staging ${SMOKE_EXTRA[@]+"${SMOKE_EXTRA[@]}"}
  fi
fi
