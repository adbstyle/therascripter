#!/usr/bin/env bash
#
# Baut das Programm `crispasr` (CrispASR, MIT) aus einem fest gepinnten Stand
# als statisches, Homebrew-freies Binary für das App-Bundle. Es führt
# Cohere Transcribe 2 aus, das Standardmodell der Spracherkennung (ADR-011).
#
# Ergebnis:
#   resources/crispasr/bin/crispasr     statisch (nur /System und /usr/lib),
#                                       arm64, minos 14.0, ad-hoc signiert
#   resources/crispasr/BUILD_INFO       Pin, Werkzeuge, sha256 des Binaries
#   resources/crispasr/LICENSES.txt     Lizenztexte (gleich wie in der App)
#
# Anders als setup-whisper.sh / setup-llama.sh kein Homebrew-Paket: Kontrolle
# über die Build-Optionen, keine fremden Binärdateien, keine Laufzeit-
# Abhängigkeit ausser macOS. cmake darf aus Homebrew kommen (nur Werkzeug).
#
# Was KEIN Build-Schalter entfernt (in v0.8.60 im Quelltext fest verdrahtet):
# Download-Code (`curl`/`wget` über system(), ausgelöst u. a. durch `-m auto`,
# --auto-download, --hf-repo), Server-Code (cpp-httplib) und der espeak-Lader
# (dlopen, nur für Sprachausgabe). Die App darf diese Wege nie erreichen: sie
# übergibt immer einen ausdrücklichen Modellpfad und nie eine Download-Option.
#
# Usage:
#   ./scripts/setup-crispasr.sh            # klonen (falls nötig), bauen, prüfen
#   ./scripts/setup-crispasr.sh --clean    # Quelle und Build neu anlegen
#   ./scripts/setup-crispasr.sh --model    # zusätzlich Cohere Transcribe 2 laden
#   ./scripts/setup-crispasr.sh --model-only  # nur das Modell (ohne Build)
#
# Das Modell (~1.5 GB) kommt von R2; Pfad, URL und sha256 liest das Skript aus
# src/shared/model-catalog.ts (Eintrag mit runtime 'crispasr'), wie
# setup-llama.sh --model. Es ist das Standardmodell der Spracherkennung
# (ADR-011); release.sh verlangt es auf dem Release-Mac (--model-only).
#
# Dauer: rund 7 min auf einem M5 Pro (Metal-Shader werden eingebettet).
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

# ── Pin ──────────────────────────────────────────────────────────────────────
# Tag UND voller Commit: ein verschobener Tag bricht den Build ab. Die
# Submodul-Commits sind die, die v0.8.60 einträgt. Ein neuer Pin braucht die
# Abnahme aus dem Plan (Wortfehlerrate, Exit-Codes, 8-GB-Mac), nicht nur
# einen grünen Build. scripts/verify-bundles.sh liest den Pin aus dieser Datei.
CRISPASR_REPO='https://github.com/CrispStrobe/CrispASR'
CRISPASR_TAG='v0.8.60'
CRISPASR_COMMIT='fdbbb53cabdc926a82f0f83cc5e6d60e96240890'
GGML_COMMIT='b2c04a757044b418009c9ec7b36485429f0b714e'
C2PA_COMMIT='e40329b83f16f67bb5ddc7bb13ae18de0a9376fc'
MIN_MACOS='14.0'

WORK_DIR="$REPO_ROOT/.crispasr-build"
SRC_DIR="$WORK_DIR/src"
BUILD_DIR="$WORK_DIR/build"
OUT_DIR="$REPO_ROOT/resources/crispasr"
BIN="$OUT_DIR/bin/crispasr"
LICENSE_SRC="$REPO_ROOT/src/renderer/src/assets/licenses/crispasr.txt"

CLEAN=false
MODEL=false
MODEL_ONLY=false
while [ $# -gt 0 ]; do
  case "$1" in
    --clean) CLEAN=true; shift ;;
    --model) MODEL=true; shift ;;
    --model-only) MODEL=true; MODEL_ONLY=true; shift ;;
    *) echo "FEHLER: unbekannte Option: $1" >&2; exit 2 ;;
  esac
done

die() { echo "FATAL: $*" >&2; exit 1; }

# ── Modell ───────────────────────────────────────────────────────────────────
# Pfad, URL (R2) und sha256 aus dem Katalog — dieselbe Datei, die die App
# lädt und gegen die sie verifiziert. Kein zweiter Hash zum Synchronhalten.
download_model() {
  local info relpath url sha
  info="$(cd "$REPO_ROOT" && node_modules/.bin/tsx -e \
    "import { MODEL_DEFINITIONS } from './src/shared/model-catalog'
     const m = MODEL_DEFINITIONS.find((d) => d.group === 'asr' && d.runtime === 'crispasr')
     if (m) console.log(m.relativePath, m.url, m.sha256)")" || info=''
  read -r relpath url sha <<< "$info" || true
  [ -n "${sha:-}" ] || die 'Kein crispasr-Modell im Katalog gefunden (npm install gelaufen?)'
  local file="$HOME/.therascript/models/$relpath"
  mkdir -p "$(dirname "$file")"
  if [ ! -f "$file" ]; then
    echo "==> Lade $(basename "$file")"
    curl -L --fail -o "$file.part" "$url" || { rm -f "$file.part"; die "Download gescheitert: $url"; }
    mv "$file.part" "$file"
  else
    echo "Modell schon da: $file"
  fi
  echo '==> Prüfe SHA-256 gegen model-catalog.ts'
  if ! echo "$sha  $file" | shasum -a 256 -c -; then
    rm -f "$file"
    die "SHA-256 stimmt nicht mit dem Katalog überein — Datei gelöscht: $file"
  fi
}

if $MODEL_ONLY; then
  download_model
  exit 0
fi

# ── Werkzeuge ────────────────────────────────────────────────────────────────
CMAKE="$(command -v cmake || true)"
[ -n "$CMAKE" ] || die 'cmake fehlt (brew install cmake)'
command -v git >/dev/null || die 'git fehlt'
SDK_PATH="$(xcrun --show-sdk-path 2>/dev/null || true)"
[ -d "$SDK_PATH" ] || die 'macOS-SDK nicht gefunden (xcode-select --install)'
[ -f "$LICENSE_SRC" ] || die "Lizenztext fehlt: $LICENSE_SRC"

# Bauen mit leerer Umgebung: CPATH, LIBRARY_PATH, CFLAGS oder ein Homebrew-
# PKG_CONFIG_PATH aus der Entwickler-Shell dürfen nicht in den Build lecken.
BUILD_PATH="/usr/bin:/bin:/usr/sbin:/sbin:$(dirname "$CMAKE")"
clean_env() {
  env -i HOME="$HOME" PATH="$BUILD_PATH" TMPDIR="${TMPDIR:-/tmp}" LANG=C "$@"
}

# ── Quelle ───────────────────────────────────────────────────────────────────
if [ "$CLEAN" = true ]; then
  rm -rf "$WORK_DIR"
fi

source_matches_pin() {
  [ -d "$SRC_DIR/.git" ] || return 1
  [ "$(git -C "$SRC_DIR" rev-parse HEAD 2>/dev/null)" = "$CRISPASR_COMMIT" ] || return 1
  [ -z "$(git -C "$SRC_DIR" status --porcelain --ignore-submodules=none 2>/dev/null)" ] || return 1
}

if ! source_matches_pin; then
  echo "==> Klone CrispASR $CRISPASR_TAG"
  rm -rf "$SRC_DIR" "$BUILD_DIR"
  mkdir -p "$WORK_DIR"
  git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$CRISPASR_TAG" \
    "$CRISPASR_REPO" "$SRC_DIR"
  # Submodule am eingetragenen Commit, flach. Lehnt der Server den Abruf
  # eines einzelnen Commits ab, voll nachladen.
  if ! git -C "$SRC_DIR" submodule update --quiet --init --recursive --depth 1; then
    git -C "$SRC_DIR" submodule update --quiet --init --recursive
  fi
fi

echo '==> Prüfe Quelle gegen den Pin'
actual_commit="$(git -C "$SRC_DIR" rev-parse HEAD)"
[ "$actual_commit" = "$CRISPASR_COMMIT" ] \
  || die "Tag $CRISPASR_TAG zeigt auf $actual_commit statt $CRISPASR_COMMIT (Tag verschoben?)"
actual_ggml="$(git -C "$SRC_DIR/ggml" rev-parse HEAD)"
[ "$actual_ggml" = "$GGML_COMMIT" ] || die "Submodul ggml: $actual_ggml statt $GGML_COMMIT"
actual_c2pa="$(git -C "$SRC_DIR/third_party/c2pa-audio" rev-parse HEAD)"
[ "$actual_c2pa" = "$C2PA_COMMIT" ] || die "Submodul c2pa-audio: $actual_c2pa statt $C2PA_COMMIT"
[ -z "$(git -C "$SRC_DIR" status --porcelain --ignore-submodules=none)" ] \
  || die "Quelle ist verändert: $SRC_DIR (--clean)"

# ── C++-Header ───────────────────────────────────────────────────────────────
# Manche Command-Line-Tools-Installationen finden die libc++-Header nicht
# (`fatal error: 'cstdio' file not found`). Nur dann den SDK-Pfad ergänzen —
# ein unnötiges -isystem verschöbe die Header-Reihenfolge auf intakten Macs.
CXX_EXTRA=''
probe_dir="$(mktemp -d)"
trap 'rm -rf "$probe_dir"' EXIT
printf '#include <cstdio>\nint main() { return 0; }\n' > "$probe_dir/probe.cpp"
if ! clean_env xcrun clang++ -std=c++17 -c "$probe_dir/probe.cpp" -o "$probe_dir/probe.o" \
  >/dev/null 2>&1; then
  CXX_EXTRA="-isystem $SDK_PATH/usr/include/c++/v1"
  echo "==> libc++-Header nicht gefunden, ergänze: $CXX_EXTRA"
  clean_env xcrun clang++ -std=c++17 $CXX_EXTRA -c "$probe_dir/probe.cpp" \
    -o "$probe_dir/probe.o" >/dev/null 2>&1 || die 'C++-Compiler findet <cstdio> auch mit SDK-Pfad nicht'
fi
rm -rf "$probe_dir"

# ── Build ────────────────────────────────────────────────────────────────────
# Optionen und ihre Gründe (gemessen in Phase 0, V3):
# - BUILD_SHARED_LIBS=OFF, GGML_METAL_EMBED_LIBRARY=ON: ein einziges Binary,
#   kein ggml-Plugin-dlopen (die Falle des llama-Bundles entfällt).
# - GGML_NATIVE=OFF, arm64, minos 14.0: läuft auf jedem Apple-Silicon-Mac,
#   nicht nur auf der CPU des Build-Macs.
# - GGML_OPENMP=OFF: sonst bräuchte es libomp aus Homebrew.
# - OPUS/AMR/ESPEAK_NG/CURL/SDL2/COREML aus, *_FETCH aus: keine Homebrew-
#   Bibliotheken, kein Netz während des Builds, kein GPL-Code (espeak-ng).
# - LAME, Opus und sentencepiece sucht der Build auch mit abgeschalteten
#   Optionen (find_library ohne Bedingung). Die Variablen werden deshalb auf
#   OFF vorbelegt: find_library überspringt die Suche, wenn die Variable schon
#   einen Wert hat, der nicht auf -NOTFOUND endet. Dazu bleiben Homebrew,
#   /usr/local, MacPorts (/opt/local) und Fink (/sw) aus allen find_*-Aufrufen.
# - CRISPASR_BUILD_EXAMPLES=ON: das Ziel crispasr-cli liegt in examples/cli.
cmake_args=(
  -S "$SRC_DIR" -B "$BUILD_DIR"
  -DCMAKE_BUILD_TYPE=Release
  -DBUILD_SHARED_LIBS=OFF
  -DGGML_METAL=ON -DGGML_METAL_EMBED_LIBRARY=ON
  -DGGML_NATIVE=OFF -DGGML_OPENMP=OFF
  "-DCMAKE_OSX_DEPLOYMENT_TARGET=$MIN_MACOS" -DCMAKE_OSX_ARCHITECTURES=arm64
  '-DCMAKE_IGNORE_PREFIX_PATH=/opt/homebrew;/usr/local;/opt/local;/sw'
  -DLAME_LIBRARY=OFF -DOPUS_LIBRARY=OFF -DSENTENCEPIECE_LIB=OFF
  -DCRISPASR_BUILD_EXAMPLES=ON -DCRISPASR_BUILD_TESTS=OFF -DCRISPASR_BUILD_SERVER=OFF
  -DCRISPASR_CURL=OFF -DCRISPASR_SDL2=OFF -DCRISPASR_COREML=OFF
  -DCRISPASR_OPUS=OFF -DCRISPASR_OPUS_FETCH=OFF
  -DCRISPASR_AMR=OFF -DCRISPASR_AMR_FETCH=OFF
  -DCRISPASR_WITH_ESPEAK_NG=OFF
  -DCRISPASR_C2PA_FETCH=OFF
)
if [ -n "$CXX_EXTRA" ]; then
  cmake_args+=("-DCMAKE_CXX_FLAGS=$CXX_EXTRA" "-DCMAKE_OBJCXX_FLAGS=$CXX_EXTRA")
fi

# Immer mit leerem Build-Ordner: ein alter CMakeCache behielte Optionen und
# Fundstellen eines früheren Laufs (etwa das -isystem oben), und BUILD_INFO
# beschriebe dann einen anderen Build. Die Quelle bleibt wiederverwendet.
rm -rf "$BUILD_DIR"
echo '==> Konfiguriere'
clean_env "$CMAKE" "${cmake_args[@]}" > "$WORK_DIR/configure.log" 2>&1 \
  || { tail -30 "$WORK_DIR/configure.log" >&2; die "cmake-Konfiguration gescheitert ($WORK_DIR/configure.log)"; }

# Was die Konfiguration gefunden hat, muss zu den Optionen passen — ein
# still gefundenes libmp3lame oder OpenMP wäre ein Homebrew-Verweis.
# Erwartet: «Could NOT find OpenMP», «MP3 output: glint (libmp3lame fallback
# not found)», «Opus output disabled», «libsentencepiece not found». Die
# Meldungen erscheinen nur bei leerem Cache verlässlich (siehe rm -rf oben).
if grep -qE '^-- Found OpenMP|libmp3lame fallback$|Opus output enabled|using libsentencepiece' \
  "$WORK_DIR/configure.log"; then
  grep -E 'OpenMP|MP3 output|Opus output|sentencepiece' "$WORK_DIR/configure.log" >&2
  die 'Konfiguration hat eine Bibliothek ausserhalb von macOS gefunden (LAME, Opus, sentencepiece oder OpenMP)'
fi

echo "==> Baue crispasr-cli (dauert einige Minuten, Log: $WORK_DIR/build.log)"
clean_env "$CMAKE" --build "$BUILD_DIR" --target crispasr-cli -j "$(sysctl -n hw.ncpu)" \
  > "$WORK_DIR/build.log" 2>&1 \
  || { tail -30 "$WORK_DIR/build.log" >&2; die "Build gescheitert ($WORK_DIR/build.log)"; }

BUILT="$BUILD_DIR/bin/crispasr"
[ -f "$BUILT" ] || die "Build-Ergebnis fehlt: $BUILT"

# ── Installieren ─────────────────────────────────────────────────────────────
echo "==> Installiere nach $OUT_DIR"
rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR/bin"
cp "$BUILT" "$BIN"
cp "$LICENSE_SRC" "$OUT_DIR/LICENSES.txt"
# Owner-Write-Bit: «Dennoch öffnen» schreibt die Freigabe in jede Datei des
# Bundles; ohne u+w bliebe die Quarantäne und macOS beendete das Programm beim
# Start (ADR-009). cp übernimmt hier den Modus des Build-Ergebnisses.
chmod -R u+w "$OUT_DIR"

# ── Prüfen (vor dem Signieren: nichts darunter ändert Mach-O-Bytes) ─────────
echo '==> Prüfe Binary'
archs="$(lipo -archs "$BIN")"
[ "$archs" = 'arm64' ] || die "Architektur: $archs statt arm64"

minos="$(vtool -show-build "$BIN" | awk '$1 == "minos" { print $2 }')"
[ "$minos" = "$MIN_MACOS" ] || die "minos $minos statt $MIN_MACOS"
sdk="$(vtool -show-build "$BIN" | awk '$1 == "sdk" { print $2 }')"

# Nur System-Bibliotheken: alles andere fehlt auf einem Mac ohne Homebrew.
foreign_libs="$(otool -L "$BIN" | tail -n +2 | awk '{ print $1 }' \
  | grep -vE '^(/System/Library/|/usr/lib/)' || true)"
[ -z "$foreign_libs" ] || die "Binary lädt Bibliotheken ausserhalb von macOS: $foreign_libs"

# Kein LC_RPATH: ein statisches Binary braucht keinen, und ein absoluter
# Eintrag könnte auf dem Entwickler-Mac fehlende Dateien verdecken.
rpaths="$(otool -l "$BIN" | grep -c 'cmd LC_RPATH' || true)"
[ "$rpaths" = '0' ] || die "Binary trägt $rpaths LC_RPATH-Einträge"

# espeak-ng (GPL-3.0) darf nie gelinkt sein; die Lader-Zeichenketten im
# Quelltext bleiben (siehe Kopf), ein Linker-Verweis nicht.
if otool -L "$BIN" | grep -qi 'espeak'; then die 'Binary linkt espeak-ng (GPL-3.0)'; fi

echo '==> Signiere ad-hoc'
codesign --force --sign - "$BIN"
codesign --verify --strict "$BIN" || die 'Signatur ungültig'

echo '==> Starte Binary'
# Gleiche Minimal-Umgebung wie die App (buildSubprocessEnv).
version_out="$(env -i HOME="$HOME" PATH=/usr/bin:/bin:/usr/sbin:/sbin "$BIN" --version 2>&1)" \
  || die "crispasr --version scheitert: $version_out"
printf '%s\n' "$version_out" | grep -q "${CRISPASR_COMMIT:0:8}" \
  || die "--version nennt den Commit ${CRISPASR_COMMIT:0:8} nicht: $version_out"
printf '%s\n' "$version_out" | grep -q 'metal' \
  || die "--version nennt kein Metal-Backend: $version_out"

# ── BUILD_INFO ───────────────────────────────────────────────────────────────
# verify-bundles.sh vergleicht tag/commit mit dem Pin in diesem Skript und
# sha256 mit dem Binary (auch in der gepackten App: afterPack.js signiert die
# Werkzeuge unter Contents/Resources nicht neu).
sha256="$(shasum -a 256 "$BIN" | awk '{ print $1 }')"
{
  echo "crispasr_tag=$CRISPASR_TAG"
  echo "crispasr_commit=$CRISPASR_COMMIT"
  echo "ggml_commit=$GGML_COMMIT"
  echo "c2pa_audio_commit=$C2PA_COMMIT"
  echo "minos=$minos"
  echo "sdk=$sdk"
  echo "clang=$(clean_env xcrun clang --version | head -1)"
  echo "cmake=$("$CMAKE" --version | head -1)"
  echo "cxx_extra=$CXX_EXTRA"
  echo "built_utc=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "sha256=$sha256"
} > "$OUT_DIR/BUILD_INFO"

echo "==> Fertig: $BIN"
echo "    $(printf '%s\n' "$version_out" | grep -E 'version|git sha' | tr -s ' ' | paste -sd ',' -)"
echo "    sha256 $sha256"

if $MODEL; then
  download_model
fi
