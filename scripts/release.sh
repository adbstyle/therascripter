#!/usr/bin/env bash
# release.sh — Therascript Release Script
# Bumps version, builds DMG, creates GitHub release
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PACKAGE_JSON="$ROOT_DIR/package.json"
# Wird an JEDE Release-Note angehängt (Endanwender-Anleitung, siehe Datei-Header).
INSTALL_GUIDE_FILE="$ROOT_DIR/scripts/release-install-guide.md"

# ── Helpers ─────────────────────────────────────────────────────────────────

current_version() {
  node -e "process.stdout.write(require('$PACKAGE_JSON').version)"
}

bump_patch() {
  local v="$1"
  IFS='.' read -r major minor patch <<< "$v"
  echo "$major.$minor.$((patch + 1))"
}

bump_minor() {
  local v="$1"
  IFS='.' read -r major minor _patch <<< "$v"
  echo "$major.$((minor + 1)).0"
}

bump_major() {
  local v="$1"
  IFS='.' read -r major _minor _patch <<< "$v"
  echo "$((major + 1)).0.0"
}

validate_version() {
  if ! [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "❌ Ungültiges Versionsformat: '$1' — erwartet: X.Y.Z"
    exit 1
  fi
}

set_version() {
  local new_ver="$1"
  node -e "
    const fs = require('fs');
    const pkg = JSON.parse(fs.readFileSync('$PACKAGE_JSON', 'utf8'));
    pkg.version = '$new_ver';
    fs.writeFileSync('$PACKAGE_JSON', JSON.stringify(pkg, null, 2) + '\n');
  "
}

# ── CLI-Args (Hybrid-Modus) ─────────────────────────────────────────────────
# Ohne Argumente: interaktiv wie bisher. Mit --bump/--version: nicht-interaktiv
# (keine Rückfragen) — gedacht für automatisierte Releases, bei denen der
# Aufrufer (z. B. Claude) Versionsentscheid und Release Notes liefert.

usage() {
  cat <<'EOF'
Usage: scripts/release.sh [--bump patch|minor|major | --version X.Y.Z]
                          [--notes "text" | --notes-file <pfad>]
                          [--override-release-check "<Begründung>"]
                          [--allow-unpublished-models "<Begründung>"]

Ohne Argumente: interaktiver Modus (Fragen wie bisher).
Mit --bump oder --version: nicht-interaktiv, keine Rückfragen; läuft nur auf
dem main-Branch (Ersatz für die entfallene menschliche Bestätigung).
Notes aus --notes/--notes-file; fehlen sie, werden sie von GitHub aus den
Commits generiert. Die Installationsanleitung für Endanwender
(scripts/release-install-guide.md) wird IMMER automatisch angehängt.

Vor Tag und Push läuft die Release-Prüfung (scripts/release-check/run.mjs):
Start ohne Daten, Start auf dem Seed der Vorversion samt Datenerhalt,
Aufnahme und PDF bis zur Zusammenfassung. Ist sie rot, bricht der Release ab.
--override-release-check gibt einen roten Lauf bewusst frei; die Begründung
landet in der Tag-Nachricht und im Release-Text. Interaktiv fragt das Skript
bei Rot nach einer Begründung.

Vorbedingung: Für die neue Version stehen Neuerungs-Texte in
src/shared/release-highlights.ts (1–3 Einträge). Nicht übersteuerbar.

Vorbedingung: kein Pflichtmodell im Katalog trägt published: false
(scripts/check-unpublished-models.ts, Mechanismus für künftige Modelle) —
README und Website beschreiben jedes Pflichtmodell schon.
--allow-unpublished-models übersteuert das bewusst mit Begründung.

Vorbedingung: Der Release-Mac braucht das Suchmodell unter
~/.therascript/models/search-embeddinggemma-2-text-v1 (READY und
model.safetensors). Das Skript prüft es vor Bump und Build und nennt bei
Fehlen den Weg; der Smoke-Schritt läuft mit --require-search. Diese
Vorbedingung ist nicht übersteuerbar.

Vorbedingung: Der Release-Mac braucht unter ~/.therascript/models/asr/ das
Standardmodell der Spracherkennung (Cohere Transcribe 2, Grösse und sha256
gleich dem Katalog; scripts/setup-crispasr.sh --model-only) und eines der
beiden Whisper-Modelle (die Release-Prüfung setzt es in den Seed der Vorversion
und prüft die einmalige Umstellung). Der
Smoke-Schritt läuft mit --require-asr. Nicht übersteuerbar.
EOF
}

BUMP=""
VERSION_ARG=""
NOTES_ARG=""
NOTES_FILE_ARG=""
RELEASE_CHECK_OVERRIDE=""
UNPUBLISHED_OVERRIDE=""
while [ $# -gt 0 ]; do
  case "$1" in
    --bump|--version|--notes|--notes-file|--override-release-check|--allow-unpublished-models)
      if [ $# -lt 2 ]; then
        echo "❌ Option $1 braucht einen Wert."
        usage
        exit 1
      fi
      case "$1" in
        --bump)       BUMP="$2" ;;
        --version)    VERSION_ARG="$2" ;;
        --notes)      NOTES_ARG="$2" ;;
        --notes-file) NOTES_FILE_ARG="$2" ;;
        --override-release-check)
          RELEASE_CHECK_OVERRIDE="$2"
          if [ -z "${RELEASE_CHECK_OVERRIDE// /}" ]; then
            echo "❌ --override-release-check braucht eine Begründung."
            exit 1
          fi
          ;;
        --allow-unpublished-models)
          UNPUBLISHED_OVERRIDE="$2"
          if [ -z "${UNPUBLISHED_OVERRIDE// /}" ]; then
            echo "❌ --allow-unpublished-models braucht eine Begründung."
            exit 1
          fi
          ;;
      esac
      shift 2
      ;;
    -h|--help) usage; exit 0 ;;
    *) echo "❌ Unbekannte Option: $1"; usage; exit 1 ;;
  esac
done

# ── Fail-fast: ALLE Flag-Inputs validieren, bevor irgendetwas passiert ──────
# (Build dauert >10 min und pusht Commit+Tag — ein Tippfehler in einem Flag
# darf nicht erst danach auffallen.)

if [ -n "$BUMP" ] && [ -n "$VERSION_ARG" ]; then
  echo "❌ --bump und --version schliessen sich gegenseitig aus."
  exit 1
fi
if [ -n "$BUMP" ]; then
  case "$BUMP" in
    patch|minor|major) ;;
    *) echo "❌ --bump erwartet patch|minor|major (war: $BUMP)"; exit 1 ;;
  esac
fi
if [ -n "$VERSION_ARG" ]; then
  validate_version "$VERSION_ARG"
fi
if [ -n "$NOTES_ARG" ] && [ -n "$NOTES_FILE_ARG" ]; then
  echo "❌ --notes und --notes-file schliessen sich gegenseitig aus."
  exit 1
fi

# Notes-Quelle sofort auflösen — ab hier gibt es nur noch NOTES_BODY.
NOTES_BODY=""
if [ -n "$NOTES_FILE_ARG" ]; then
  if [ ! -f "$NOTES_FILE_ARG" ]; then
    echo "❌ --notes-file nicht gefunden: $NOTES_FILE_ARG"
    exit 1
  fi
  NOTES_BODY="$(cat "$NOTES_FILE_ARG")"
elif [ -n "$NOTES_ARG" ]; then
  NOTES_BODY="$NOTES_ARG"
fi

# Pflichtmodell mit published: false (Mechanismus für künftige Modelle): README und
# Website nennen es schon — vor dem Build abbrechen, nicht nach 10 Minuten.
if ! (cd "$ROOT_DIR" && npx --no-install tsx scripts/check-unpublished-models.ts); then
  if [ -z "$UNPUBLISHED_OVERRIDE" ]; then
    echo "   Bewusst trotzdem releasen: --allow-unpublished-models \"<Begründung>\""
    exit 1
  fi
  echo "⚠️  Übersteuert: $UNPUBLISHED_OVERRIDE"
fi

# Suchmodell auf dem Release-Mac (smoke-packaged.sh --require-search): vor Bump
# und Build prüfen, nicht erst im Smoke-Schritt nach dem Packen. Nur lesend.
SEARCH_DIR_NAME="$(sed -n "s/^export const SEARCH_MODEL_DIR_NAME = '\([^']*\)'.*/\1/p" "$ROOT_DIR/src/shared/model-catalog.ts")"
SEARCH_DIR="$HOME/.therascript/models/${SEARCH_DIR_NAME:-search-embeddinggemma-2-text-v1}"
if [ ! -f "$SEARCH_DIR/READY" ] || [ ! -f "$SEARCH_DIR/model.safetensors" ]; then
  echo "❌ Suchmodell fehlt auf diesem Mac: $SEARCH_DIR (READY / model.safetensors)"
  echo "   Der Smoke-Schritt läuft mit --require-search und wäre nach dem Build rot."
  echo "   Weg 1: Archiv von R2 laden, sha256 gegen den Katalog prüfen, entpacken"
  echo "   (das Archiv enthält keinen Ordner, nur die Dateien):"
  echo "     curl -fL -o /tmp/embeddinggemma-2-text-v1.tar.gz https://pub-f6971d643e3a464ba6977c0816c43e50.r2.dev/embeddinggemma-2-text-v1.tar.gz"
  echo "     shasum -a 256 /tmp/embeddinggemma-2-text-v1.tar.gz   # Soll: sha256 des Eintrags embeddinggemma-2-text in src/shared/model-catalog.ts"
  echo "     mkdir -p \"$SEARCH_DIR\" && tar -xzf /tmp/embeddinggemma-2-text-v1.tar.gz -C \"$SEARCH_DIR\""
  echo "   Weg 2: die App mit dem neuen Katalog starten (ModelProvisioner lädt es im Hintergrund)."
  exit 1
fi

# Standardmodell der Spracherkennung (Cohere, smoke-packaged.sh --require-asr)
# und der bisherige Standard (Whisper, für den Seed der Vorversion der
# Release-Prüfung): vor Bump und Build. Prüfsumme gegen den Katalog — eine
# abweichende Datei liesse den Smoke grün, das Update aber bei allen scheitern.
# Nur lesend.
ASR_DIR="$HOME/.therascript/models/asr"
read -r ASR_NAME ASR_SHA ASR_SIZE < <(cd "$ROOT_DIR" && npx --no-install tsx scripts/lib/crispasr-smoke.ts info)
if [ -z "${ASR_NAME:-}" ] || [ ! -f "$ASR_DIR/$ASR_NAME" ]; then
  echo "❌ Standardmodell der Spracherkennung fehlt: $ASR_DIR/${ASR_NAME:-<unbekannt>}"
  echo "   Laden (Pfad, URL und sha256 aus dem Katalog): scripts/setup-crispasr.sh --model-only"
  exit 1
fi
if [ "$(stat -f%z "$ASR_DIR/$ASR_NAME")" != "$ASR_SIZE" ] \
  || [ "$(shasum -a 256 "$ASR_DIR/$ASR_NAME" | cut -d' ' -f1)" != "$ASR_SHA" ]; then
  echo "❌ $ASR_DIR/$ASR_NAME passt nicht zum Katalog (Grösse oder sha256)."
  echo "   Neu laden: rm \"$ASR_DIR/$ASR_NAME\" && scripts/setup-crispasr.sh --model-only"
  exit 1
fi
if [ ! -f "$ASR_DIR/ggml-large-v3-turbo-q5_0.bin" ] \
  && [ ! -f "$ASR_DIR/ggml-large-v3-turbo-german-q5_0.bin" ]; then
  echo "❌ Kein Whisper-Modell unter $ASR_DIR"
  echo "   Die Release-Prüfung setzt eines in den Seed der Vorversion (einmalige Umstellung)."
  echo "   Laden: scripts/setup-whisper.sh --model"
  exit 1
fi

# crispasr-Bundle (scripts/setup-crispasr.sh) vor Bump und Build: es ist nicht
# eingecheckt, und ein Stand ausser dem Pin ist ungemessen. verify-bundles.sh
# prüft dasselbe nach dem Packen noch einmal (samt sha256), dann aber erst
# nach dem Build. Nur lesend.
CRISPASR_INFO="$ROOT_DIR/resources/crispasr/BUILD_INFO"
PIN_COMMIT="$(sed -n "s/^CRISPASR_COMMIT='\(.*\)'$/\1/p" "$ROOT_DIR/scripts/setup-crispasr.sh")"
if [ ! -x "$ROOT_DIR/resources/crispasr/bin/crispasr" ] || [ ! -f "$CRISPASR_INFO" ] \
  || [ -z "$PIN_COMMIT" ] || ! grep -qx "crispasr_commit=$PIN_COMMIT" "$CRISPASR_INFO"; then
  echo "❌ crispasr-Bundle fehlt oder passt nicht zum Pin in scripts/setup-crispasr.sh."
  echo "   Neu bauen: scripts/setup-crispasr.sh"
  exit 1
fi

# Hilfsprogramm der KI-Verbindungen (scripts/setup-mcp.sh): nicht eingecheckt,
# und electron-builder übergeht einen fehlenden Ordner wortlos. «Neuer als das
# Programm» heisst: seit dem letzten Bau geändert.
MCP_DIR="$ROOT_DIR/resources/mcp"
MCP_SRC="$ROOT_DIR/swift_cli/therascript_mcp"
if [ ! -x "$MCP_DIR/therascript-mcp" ] \
  || ! cmp -s "$MCP_DIR/tools.json" "$ROOT_DIR/src/shared/ai/tools.json" \
  || [ -n "$(find "$MCP_SRC/Package.swift" "$MCP_SRC/Sources" -newer "$MCP_DIR/therascript-mcp")" ]; then
  echo "❌ Hilfsprogramm der KI-Verbindungen fehlt oder ist veraltet: $MCP_DIR"
  echo "   Neu bauen: scripts/setup-mcp.sh"
  exit 1
fi

if [ ! -f "$INSTALL_GUIDE_FILE" ]; then
  echo "❌ Installationsanleitung fehlt: $INSTALL_GUIDE_FILE"
  exit 1
fi

INTERACTIVE=true
if [ -n "$BUMP" ] || [ -n "$VERSION_ARG" ]; then
  INTERACTIVE=false
  # Branch-Guard: interaktiv fängt der Mensch am Bestätigungs-Prompt einen
  # falschen Branch ab — nicht-interaktiv muss das Skript es tun. Ein Release
  # von einem Feature-Branch würde dessen HEAD pushen und ungemergten Code
  # öffentlich veröffentlichen.
  CURRENT_BRANCH="$(git -C "$ROOT_DIR" branch --show-current)"
  if [ "$CURRENT_BRANCH" != "main" ]; then
    echo "❌ Nicht-interaktives Release nur vom main-Branch (aktuell: $CURRENT_BRANCH)."
    exit 1
  fi
fi

# ── Version selection ────────────────────────────────────────────────────────

CURRENT="$(current_version)"
NEXT_PATCH="$(bump_patch "$CURRENT")"
NEXT_MINOR="$(bump_minor "$CURRENT")"
NEXT_MAJOR="$(bump_major "$CURRENT")"

# Der interaktive Modus FÜLLT nur BUMP/VERSION_ARG — die Auflösung zu
# NEW_VERSION teilt er sich danach mit dem Flag-Pfad (eine Implementierung,
# eine Validierung).
if [ "$INTERACTIVE" = true ]; then
  echo ""
  echo "╔══════════════════════════════════════════╗"
  echo "║        Therascript Release Script        ║"
  echo "╚══════════════════════════════════════════╝"
  echo ""
  echo "  Aktuelle Version: $CURRENT"
  echo ""
  echo "  Wähle neue Version:"
  echo "    1) Patch  → $NEXT_PATCH"
  echo "    2) Minor  → $NEXT_MINOR"
  echo "    3) Major  → $NEXT_MAJOR"
  echo "    4) Eigene Version eingeben"
  echo ""
  read -rp "  Auswahl [1-4]: " choice

  case "$choice" in
    1) BUMP="patch" ;;
    2) BUMP="minor" ;;
    3) BUMP="major" ;;
    4) read -rp "  Version eingeben (z.B. 1.2.3): " VERSION_ARG ;;
    *) echo "❌ Ungültige Auswahl."; exit 1 ;;
  esac
fi

if [ -n "$VERSION_ARG" ]; then
  validate_version "$VERSION_ARG"
  NEW_VERSION="$VERSION_ARG"
else
  case "$BUMP" in
    patch) NEW_VERSION="$NEXT_PATCH" ;;
    minor) NEW_VERSION="$NEXT_MINOR" ;;
    major) NEW_VERSION="$NEXT_MAJOR" ;;
  esac
fi

# Neuerungs-Texte (Issue #152): ohne gültigen Eintrag keine Version — vor dem
# Bump, damit nichts teilweise veröffentlicht zurückbleibt.
if ! (cd "$ROOT_DIR" && npx --no-install tsx scripts/check-release-highlights.ts "$NEW_VERSION"); then
  exit 1
fi

if [ "$INTERACTIVE" = true ]; then
  echo ""
  echo "  Neue Version: $NEW_VERSION"
  read -rp "  Fortfahren? [j/N] " confirm
  [[ "$confirm" =~ ^[jJyY]$ ]] || { echo "Abgebrochen."; exit 0; }

  if [ -z "$NOTES_BODY" ]; then
    echo ""
    echo "  Release Notes (optional, leer = von GitHub aus Commits generiert):"
    read -rp "  > " NOTES_BODY
  fi
else
  echo ""
  echo "Release (nicht-interaktiv): $CURRENT → $NEW_VERSION"
fi

# ── Version bump ─────────────────────────────────────────────────────────────

echo ""
echo "→ Setze Version auf $NEW_VERSION in package.json …"
set_version "$NEW_VERSION"

# ── Git commit (nur lokal — Push erst NACH erfolgreichem Build + Verify) ────

cd "$ROOT_DIR"

echo "→ Git commit (lokal) …"
git add package.json

# Only commit if package.json actually changed
if git diff --cached --quiet; then
  echo "  (keine Änderung in package.json — überspringe commit)"
else
  git commit -m "chore: bump version to $NEW_VERSION"
fi

# ── Build DMG ────────────────────────────────────────────────────────────────

echo ""
echo "→ Baue DMG (npm run package) …"
cd "$ROOT_DIR"
npm run package electron-builder.yml

# ── Locate DMG ───────────────────────────────────────────────────────────────

DMG_PATH="$ROOT_DIR/dist/Therascript.dmg"

if [[ ! -f "$DMG_PATH" ]]; then
  echo "❌ DMG nicht gefunden: $DMG_PATH"
  echo "   (Version-Commit ist nur lokal — mit 'git reset HEAD~1' rückgängig machbar.)"
  exit 1
fi

echo "  DMG: $DMG_PATH"

# ── Verify + Smoke (Release-Gate) ────────────────────────────────────────────
# Prüft die GEPACKTE .app: Bundles self-contained (statisch) + alle ML-Tools
# laufen in einer Homebrew-freien Sandbox (Runtime). Bei Rot hat noch nichts
# die Maschine verlassen — kein Tag, kein Push, kein Release.

echo ""
echo "→ Verifiziere Bundles + Runtime-Smoke …"
if ! "$ROOT_DIR/scripts/verify-bundles.sh" --app "$ROOT_DIR/dist/mac-arm64/Therascript.app" --smoke --require-search --require-asr; then
  echo ""
  echo "❌ Verifikation fehlgeschlagen — Release abgebrochen."
  echo "   Nichts wurde gepusht. Fix committen (Version-Commit ggf. amenden) und erneut starten."
  exit 1
fi

# ── Release-Prüfung (Issue #170) ─────────────────────────────────────────────
# Startet die gepackte App isoliert: ohne Daten bis zur Ersteinrichtung, auf
# dem Seed der zuletzt veröffentlichten Version (alle Inhalte erhalten) und
# mit einer Aufnahme und einem PDF bis zur Zusammenfassung. Einen Rückweg zur
# Vorversion gibt es nicht (ADR-009) — diese Prüfung ist das Sicherheitsnetz.
# Bei Rot nur weiter mit dokumentierter Begründung.

echo ""
echo "→ Release-Prüfung (Start, Daten der Vorversion, Verarbeitung) …"
RELEASE_CHECK_NOTE=""
if ! node "$ROOT_DIR/scripts/release-check/run.mjs" --app "$ROOT_DIR/dist/mac-arm64/Therascript.app"; then
  if [ -z "$RELEASE_CHECK_OVERRIDE" ] && [ "$INTERACTIVE" = true ]; then
    echo ""
    read -r -p "Release trotzdem veröffentlichen? Begründung (leer = abbrechen): " RELEASE_CHECK_OVERRIDE
  fi
  if [ -z "${RELEASE_CHECK_OVERRIDE// /}" ]; then
    echo ""
    echo "❌ Release-Prüfung rot — Release abgebrochen. Details oben."
    echo "   Nichts wurde gepusht. Bewusst freigeben: --override-release-check \"<Begründung>\""
    exit 1
  fi
  RELEASE_CHECK_NOTE="$RELEASE_CHECK_OVERRIDE"
  echo "⚠️  Release-Prüfung rot, bewusst freigegeben: $RELEASE_CHECK_NOTE"
fi

# ── Update-Beschreibung vorab erzeugen und signieren (Issue #163) ───────────
# Fail-fast vor Tag und Push: Fehlt ein Modell-Artefakt auf R2 oder kann der
# Signaturschlüssel nicht signieren, hat noch nichts die Maschine verlassen.

echo ""
echo "→ Erzeuge und signiere die Update-Beschreibung (Probelauf) …"
if ! "$ROOT_DIR/scripts/publish-manifest.sh" --from-catalog --dmg "$DMG_PATH" --dry-run >/dev/null; then
  echo ""
  echo "❌ Update-Beschreibung lässt sich nicht erzeugen oder signieren — Release abgebrochen."
  echo "   Nichts wurde gepusht. Grund siehe oben."
  exit 1
fi

# ── Git tag + push (erst jetzt — Build, Verify und Release-Prüfung sind grün) ─

# Only create tag if it doesn't exist yet
if git rev-parse "v$NEW_VERSION" >/dev/null 2>&1; then
  echo "  (Tag v$NEW_VERSION existiert bereits — überspringe)"
elif [ -n "$RELEASE_CHECK_NOTE" ]; then
  git tag -a "v$NEW_VERSION" -m "Release v$NEW_VERSION" \
    -m "Release-Prüfung übersteuert: $RELEASE_CHECK_NOTE"
else
  git tag -a "v$NEW_VERSION" -m "Release v$NEW_VERSION"
fi

echo "→ Push commit + tag …"
git push origin HEAD
git push origin "v$NEW_VERSION"

# ── GitHub Release ───────────────────────────────────────────────────────────
# Die Installationsanleitung (scripts/release-install-guide.md) wird IMMER an
# die Notes angehängt — die Anwender sind technisch nicht versiert und
# brauchen bei jedem Release die exakten Schritte. Der Guide liegt als eigene
# Markdown-Datei vor (editierbar ohne Shell-Quoting-Fallen); Schritte und
# Fakten mit README.md, website/installation.html, der Kurzform auf
# website/index.html und build/dmg-background.svg synchron halten.

echo ""
echo "→ Erstelle GitHub Release v$NEW_VERSION …"

if [ -z "$NOTES_BODY" ]; then
  # Von GitHub aus den Commits generieren. Muss NACH dem Tag-Push laufen
  # (generate-notes referenziert den Tag). Kein --generate-notes-Flag möglich:
  # gh release create kann es nicht mit --notes-file kombinieren, und der
  # Guide muss angehängt werden. Fehler hier NICHT verschlucken — ein
  # changelog-loses Release soll laut auffallen, auch wenn wir es (mit Guide)
  # trotzdem veröffentlichen.
  if ! NOTES_BODY="$(gh api "repos/{owner}/{repo}/releases/generate-notes" \
      -f tag_name="v$NEW_VERSION" --jq .body)"; then
    NOTES_BODY=""
    echo "⚠️  GitHub-Notes-Generierung fehlgeschlagen — das Release enthält nur"
    echo "    die Installationsanleitung. Changelog nachtragen mit:"
    echo "    gh release edit v$NEW_VERSION --notes-file <datei>"
  fi
fi

NOTES_TMP="$(mktemp -t therascript-release-notes)"
trap 'rm -f "$NOTES_TMP"' EXIT
{
  if [ -n "$NOTES_BODY" ]; then
    printf '%s\n\n' "$NOTES_BODY"
  fi
  if [ -n "$RELEASE_CHECK_NOTE" ]; then
    printf '> ⚠️ **Release-Prüfung übersteuert:** %s\n\n' "$RELEASE_CHECK_NOTE"
  fi
  if [ -n "$NOTES_BODY" ] || [ -n "$RELEASE_CHECK_NOTE" ]; then
    printf -- '---\n\n'
  fi
  cat "$INSTALL_GUIDE_FILE"
} > "$NOTES_TMP"

# Als Entwurf: Öffentlich (Release-Seite, «latest»-Download der Website)
# wird die Version erst, wenn ihr DMG geprüft und die signierte
# Update-Beschreibung veröffentlicht ist (Issue #163, AK 4).
gh release create "v$NEW_VERSION" \
  --draft \
  --title "Therascript v$NEW_VERSION" \
  --notes-file "$NOTES_TMP" \
  "$DMG_PATH"

# ── Signierte Update-Beschreibung (Issue #163) ───────────────────────────────
# Angeboten wird eine Version erst über das signierte Manifest — und erst,
# wenn das DMG nachweislich unverändert auf GitHub abrufbar ist (AK 4).

echo ""
echo "→ Prüfe das hochgeladene DMG …"
LOCAL_DMG_SHA=$(shasum -a 256 "$DMG_PATH" | cut -d' ' -f1)
REMOTE_DMG_DIGEST=$(gh release view "v$NEW_VERSION" --json assets \
  --jq '.assets[] | select(.name == "Therascript.dmg") | .digest')
if [ "$REMOTE_DMG_DIGEST" != "sha256:$LOCAL_DMG_SHA" ]; then
  echo "❌ Das DMG im Release-Entwurf weicht ab (lokal sha256:$LOCAL_DMG_SHA, GitHub ${REMOTE_DMG_DIGEST:-<fehlt>})."
  echo "   Der Entwurf ist nicht öffentlich. DMG ersetzen: gh release upload v$NEW_VERSION \"$DMG_PATH\" --clobber"
  echo "   Dann: scripts/publish-manifest.sh --from-catalog --dmg \"$DMG_PATH\" && gh release edit v$NEW_VERSION --draft=false"
  exit 1
fi

# Modell-Einträge UND latestAppVersion aus dem Katalog dieses Releases — nicht
# nur die App-Version patchen: sonst zeigte das Manifest nach einem neuen
# Artefakt weiter aufs alte, und frische Installationen bekämen ein "Update"
# zurück darauf angeboten (Trigger ist der sha-Vergleich).
echo ""
echo "→ Veröffentliche die signierte Update-Beschreibung (latestAppVersion=$NEW_VERSION) …"
if ! "$ROOT_DIR/scripts/publish-manifest.sh" --from-catalog --dmg "$DMG_PATH"; then
  echo "❌ Manifest nicht veröffentlicht — der Release bleibt ein nicht öffentlicher Entwurf."
  echo "   Grund siehe oben. Beheben, dann: scripts/publish-manifest.sh --from-catalog --dmg \"$DMG_PATH\" && gh release edit v$NEW_VERSION --draft=false"
  exit 1
fi

# Erst jetzt öffentlich. Das Manifest zeigt schon auf die Download-URL; bis
# der Entwurf veröffentlicht ist, scheitert ein Download dort und wird von der
# App später wiederholt — umgekehrt wäre die Version ohne Echtheitsnachweis
# öffentlich.
echo ""
echo "→ Veröffentliche den Release …"
DMG_URL="https://github.com/adbstyle/therascripter/releases/download/v$NEW_VERSION/Therascript.dmg"
if ! gh release edit "v$NEW_VERSION" --draft=false --latest >/dev/null || ! curl -fsSIL -o /dev/null "$DMG_URL"; then
  echo "❌ Release nicht veröffentlicht oder DMG nicht abrufbar ($DMG_URL)."
  echo "   Das signierte Manifest ist schon live und zeigt auf diese URL — sofort beheben:"
  echo "   gh release edit v$NEW_VERSION --draft=false --latest"
  exit 1
fi

echo ""
echo "✅ Release v$NEW_VERSION erfolgreich erstellt!"
echo "   https://github.com/adbstyle/therascripter/releases/tag/v$NEW_VERSION"
echo ""
