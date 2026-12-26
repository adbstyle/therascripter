# Therascript

Lokale Therapiesitzungs-Transkription, Pseudonymisierung und Zusammenfassung für macOS.

Therascript ist eine Electron-basierte Desktop-App, die Therapiegespräche aufnimmt, automatisch transkribiert, Sprecher erkennt, personenbezogene Daten pseudonymisiert und optional eine Zusammenfassung erstellt. Die gesamte Verarbeitung erfolgt lokal auf dem Mac, die App übermittelt von sich aus keine Inhalte aus Sitzungen. Mit dem Internet verbindet sich die App nur für Modell-Downloads und die Suche nach neuen Versionen (siehe [Datenschutz](#datenschutz-und-internetverbindung)).

## Features

- **Aufnahme & Transkription** — Live-Aufnahme mit automatischer Transkription (Hochdeutsch + Schweizerdeutsch)
- **Sprechererkennung** — Automatische Unterscheidung von bis zu 4 Sprechern (Einzel- und Paartherapie)
- **Pseudonymisierung** — Automatische Erkennung und Ersetzung von Personen, Orten, Kontaktdaten, medizinischen Identifikatoren und Geburtsdaten durch Platzhalter
- **Zusammenfassung** — Optionale lokale Zusammenfassung pseudonymisierter Sitzungen via llama.cpp
- **Sperrliste** — Persönliche Blocklist für wiederkehrende Begriffe mit bidirektionaler Umlaut-Normalisierung
- **PDF-Import** — Import und Pseudonymisierung von PDFs inkl. gescannter Dokumente via OCR
- **Review-Editor** — TipTap-basierter Editor zur Nachbearbeitung mit Clipboard-Export und Quick-Add zur Sperrliste
- **Patientendossiers** — Pro Person ein Patientendossier mit Vor- und Nachnamen, optional Geburtsdatum, Diagnosen, Medikation und Notiz und einer von der App vergebenen Dossier-ID, dazu die Zuordnung der Sprecher sowie Personen mit ihrer Rolle; Übersicht «Alle Patientendossiers» mit Filter nach Namen, Änderungen werden laufend gespeichert. Die Angaben liegen nur lokal auf dem Mac und bleiben erhalten, bis Sie das Dossier löschen oder Therascript mit «TheraScript vollständig entfernen» vom Mac entfernen (die App nur in den Papierkorb zu legen, löscht sie nicht). Beim Löschen eines Dossiers löscht die App die Sitzungen und PDF-Dokumente mit, die nur ihm zugeordnet sind; was auch einem anderen Dossier zugeordnet ist, bleibt erhalten
- **Klartext-Ansicht** — Sitzungen, Titel und Zusammenfassungen wahlweise pseudonymisiert oder mit den Klarnamen lesen und kopieren; Umschalter in der Titelleiste, die Wahl gilt für alle Sitzungen und bleibt nach einem Neustart erhalten
- **Suche** — Mit `⌘ K` oder «Suchen» in der Seitenleiste alle Sitzungen und PDF-Dokumente durchsuchen: nach Bedeutung (auch mit anderen Worten als im Text), nach genauen Begriffen (auch Wortteile, unabhängig von Gross-/Kleinschreibung und Umlaut-Schreibweise) und nach den Klarnamen pseudonymisierter Angaben, in Text, Titel und Zusammenfassung (Titel nach genauen Begriffen und Klarnamen, nicht nach Bedeutung); Patientendossiers über Teile des Namens oder die Dossier-ID. «Im Dossier suchen» beschränkt die Suche auf ein Patientendossier. Ein Treffer öffnet die Fundstelle hervorgehoben. Die Ausschnitte in den Treffern stehen immer im Klartext, auch in der pseudonymisierten Ansicht. Suchanfragen und Suchindex bleiben auf dem Mac; die fünf letzten Suchanfragen speichert die App lokal, bis Sie sie mit «Verlauf löschen» entfernen. Während einer Verarbeitung findet die Suche genaue Begriffe, Klarnamen und Patientendossiers, die Suche nach Bedeutung erst danach
- **Modell-Management** — Austauschbare ML-Modelle pro Pipeline-Schritt, verwaltbar im Einstellungen-Bereich
- **Updates in der App** — signierte Update-Beschreibung (Ed25519) auf Cloudflare R2; neue App-Versionen und neue Fassungen der Sprachmodelle kommen als **ein** Update: im Hintergrund geladen, geprüft und beim Beenden, nach 10 min Leerlauf oder auf Klick gemeinsam installiert, mit einem Neustart (abschaltbar; scheitert ein Teil, bleibt alles beim bisherigen Stand)
- **Datenschutz** — keine Übermittlung von Sitzungsinhalten von sich aus; Renderer ohne Netzwerkzugriff (CSP `connect-src 'none'`), Netzwerk nur im Main-Prozess für Modelle und Versionsprüfung, Electron Fuses gehärtet, FileVault-Prüfung
- **System-Tray** — App läuft im Hintergrund weiter, Aufnahme über Menüleisten-Icon stoppbar
- **Aufbewahrung** — Der Text von Sitzungen und PDF-Dokumenten bleibt erhalten, bis Sie ihn selbst löschen. Audioaufnahmen und Original-PDFs werden frühestens 24 Stunden nach erfolgreicher Verarbeitung gelöscht, sobald die App das nächste Mal aufräumt (beim Start und alle 6 Stunden, solange sie läuft); schlägt die Verarbeitung fehl, bleiben sie erhalten, bis Sie die Sitzung selbst löschen. Inhalte mit Aufbewahrungspflicht gehören weiterhin in die rechtlich führende Praxissoftware. Beim Löschen einer Sitzung entfernt die App alle zugehörigen Daten aus ihren Dateien (nicht aus Backups des Macs), auch ihre Einträge im Suchindex. Der Suchindex liegt nur lokal auf dem Mac. KI-Notizen bleiben lokal gespeichert, bis Sie sie, eine verknüpfte Sitzung, ein verknüpftes PDF-Dokument oder ein verknüpftes Patientendossier löschen oder TheraScript vollständig entfernen. Löschen Sie die KI-Verbindung, bleiben sie erhalten. Zu jeder KI-Verbindung speichert TheraScript lokal ein Zugriffsprotokoll: Zeitpunkt, Art des Zugriffs und die IDs der betroffenen Sitzungen, PDF-Dokumente, KI-Notizen und Patientendossiers, nie den gelesenen, gesuchten oder geschriebenen Text. Es bleibt erhalten, bis Sie die Verbindung löschen oder TheraScript vollständig entfernen. Löschen Sie eine Sitzung, ein PDF-Dokument oder ein Patientendossier, zeigt das Protokoll Titel und Namen davon nicht mehr; der Zugriff selbst bleibt mit der ID vermerkt.

## Systemvoraussetzungen

- macOS 26 (Tahoe) oder neuer (die mitgelieferte Metal-GPU-Bibliothek für die Spracherkennung wurde gegen das macOS-26-SDK gebaut; eine niedrigere Untergrenze ist als [Issue #97](https://github.com/adbstyle/therascripter/issues/97) erfasst)
- Mac mit Apple-Chip (M1 oder neuer)
- Mindestens 8 GB RAM
- ~6 GB freier Speicherplatz (App ~1 GB + ML-Modelle ~3.4 GB inkl. Suchmodell; dazu der
  Suchindex, bis ~0.7 GB bei 2'000 Sitzungen; der Erststart prüft 6 GB für Download und
  Entpacken; zusätzlich ~3.3 GB optional für Zusammenfassung)

## Installation

Ausführliche Anleitung mit Erklärungen: [adbstyle.github.io/therascripter/installation.html](https://adbstyle.github.io/therascripter/installation.html). Ein Terminal ist nicht nötig. Blockiert macOS trotzdem einmal einen Teil der App, behebt Therascript das beim Start selbst oder erklärt im Hinweis oben in der App, was zu tun ist (neu herunterladen, ersetzen, Programm-Freigabe erneut erteilen).

1. [`Therascript.dmg` herunterladen](https://github.com/adbstyle/therascripter/releases/latest/download/Therascript.dmg), doppelklicken und Therascript auf den Ordner **Programme** ziehen.
2. Therascript im Ordner **Programme** öffnen. macOS meldet, Apple könne nicht überprüfen, ob die App frei von Schadsoftware ist. Auf **Fertig** klicken, nicht auf «In den Papierkorb legen».
3. Programm-Freigabe erteilen: direkt danach in **Systemeinstellungen → Datenschutz & Sicherheit** ganz nach unten scrollen, beim Hinweis zu Therascript auf **Dennoch öffnen** klicken und mit Passwort oder Touch ID bestätigen. macOS bietet die Freigabe nur kurze Zeit nach dem blockierten Start an. Fehlt der Hinweis, Therascript erneut öffnen (Schritt 2) und gleich danach zurückkehren.
4. Beim ersten Start lädt Therascript die Sprachmodelle herunter (~3.0 GB inkl. Suchmodell; das Zusammenfassungs-Modell ist optional und kann später nachgeladen werden).

**Warum die Programm-Freigabe?** Apple bestätigt Apps nur gegen eine jährliche Gebühr. Therascript ist kostenlos und quelloffen und verzichtet auf diese Beglaubigung. Die Freigabe gilt für die ganze App samt der eingebauten Werkzeuge für Transkription, Sprechererkennung, Pseudonymisierung, Texterkennung und Zusammenfassung. Niemand bestätigt unabhängig, dass die heruntergeladene Datei vom Projekt stammt: Laden Sie Therascript nur über die Website oder die [Release-Seite](https://github.com/adbstyle/therascripter/releases).

**Updates:** Therascript aktualisiert sich selbst — neue Versionen und neue Fassungen der Sprachmodelle werden im Hintergrund geladen und gemeinsam installiert, wenn man 10 Minuten nicht am Mac arbeitet oder Therascript beendet, nie während einer Aufnahme oder Verarbeitung. Unter **Einstellungen → Updates** lässt sich ein bereitliegendes Update sofort installieren (auch über das Menüleisten-Symbol) oder die Automatik ausschalten. Ein Update lässt sich verschieben, aber nicht überspringen.

**Von Hand aktualisieren** (Versionen ohne «Einstellungen → Updates», oder wenn Therascript nicht aus dem Ordner «Programme» läuft): Therascript über das Symbol in der Menüleiste («Therascript beenden») oder mit `⌘ Q` beenden (das Schliessen des Fensters beendet die App nicht), die neue Version herunterladen, die App im Ordner **Programme** ersetzen und Schritt 2 und 3 wiederholen. Transkriptionen, Einstellungen und Modelle bleiben erhalten. Beim ersten Update auf eine Version, die Berechtigungen über Updates hinweg behält, fragt macOS einmalig erneut nach dem Mikrofon. Spätere Updates fragen nicht mehr.

> **Empfehlung:** FileVault-Verschlüsselung aktivieren — Therascript warnt, falls deaktiviert.

## Datenschutz und Internetverbindung

Aufnahmen, Transkripte, PDFs und Zusammenfassungen übermittelt Therascript nie von sich aus. Verbindet man eine KI-Anwendung (Einstellungen → KI-Verbindungen), kann sie aus den Patientendossiers, die man freigibt, Zusammenfassungen und Transkripte pseudonymisiert lesen (Titel nie), dazu Diagnosen, Medikation, Sprecherrollen und KI-Notizen. Gibt man ihr das Recht zum Schreiben, kann sie Zusammenfassungen und Transkripte auch ändern, Titel neu setzen sowie Sitzungen und PDF-Dokumente anderen Patientendossiers zuordnen, Zuordnungen lösen und KI-Notizen ablegen. Sie kann diese Inhalte an ihren Anbieter senden, auch ins Ausland. Was die Pseudonymisierung nicht erfasst hat, geht im Klartext mit. Mit dem Internet verbindet sich Therascript nur in drei Fällen:

- **Sprachmodelle herunterladen:** bei der Ersteinrichtung, beim Hinzufügen eines Modells in den Einstellungen und mit Updates: neue Fassungen der installierten Modelle und Modelle, die eine neue Version braucht, lädt Therascript automatisch zusammen mit dem Update; nach dem Ausschalten der automatischen Updates (Einstellungen → Updates) nur auf Klick. Fehlt das Suchmodell (~0.43 GB; z. B. nach dem Update von einer Version ohne Suche oder wenn der Download bei der Ersteinrichtung scheiterte), lädt Therascript es selbständig im Hintergrund nach, auch wenn die automatischen Updates ausgeschaltet sind, und versucht es bei einem Fehlschlag später erneut; bis dahin ist nur die Suche nach Bedeutung nicht verfügbar. Ebenso das neue Standardmodell der Spracherkennung (Cohere Transcribe 2, ~1.5 GB), falls es nach dem Update von einer Version mit Whisper noch fehlt; bis es da ist, transkribiert Therascript mit dem bisherigen Modell.
- **Nach neuen Versionen suchen:** beim Start, danach alle 4 Stunden und auf Klick unter Einstellungen → Updates.
- **Neue Versionen herunterladen:** automatisch, sobald eine erscheint; nach dem Ausschalten der automatischen Updates (Einstellungen → Updates) nur auf Klick.

**Kopieren und Zwischenablage:** Kopiert wird immer die gewählte Ansicht (Umschalter «Pseudonymisiert | Klartext» oben rechts) — gleich ob über den Kopieren-Knopf im Editor, mit `⌘ C`/`⌘ X`, durch Ziehen von Text oder aus Titel und Zusammenfassung. In der pseudonymisierten Ansicht erscheinen pseudonymisierte Angaben als Platzhalter wie `[PERSON 1]`; was die Pseudonymisierung nicht erfasst hat (übersehene oder selbst getippte Namen), steht auch dort im Klartext. In der Klartext-Ansicht stehen an Stelle der Platzhalter die Originale. Beide Ansichten enthalten die Rollen zugeordneter Sprecher, auch selbst eingegebene. Kopierter Text verlässt Therascript über die Zwischenablage des Macs: Andere Apps können ihn dort lesen, und macOS kann ihn über die «Universelle Zwischenablage» an Ihre anderen Apple-Geräte weitergeben. Therascript leert die Zwischenablage nicht. Dasselbe gilt für «Als Datei kopieren»: Der Knopf im Editor legt den Text in der gewählten Ansicht als Markdown-Datei in die Zwischenablage, jener auf der Seite eines Patientendossiers die Stammdaten und alle fertigen Einträge; von den Stammdaten eines Patientendossiers stehen in der pseudonymisierten Ansicht nur Diagnosen und Medikation darin, dazu die Rollen zugeordneter Sprecher, auch selbst eingegebene. Therascript behält nur die zuletzt kopierte Datei unter `~/.therascript/export/`.

Modelle und Versionsliste kommen von Cloudflare R2 (Cloudflare, Inc., USA; Speicherort Osteuropa, Auslieferung über das weltweite Cloudflare-Netz), das Installationspaket neuer Versionen von GitHub (GitHub Inc., USA). Beide sehen dabei IP-Adresse, Zeitpunkt und abgerufene Datei. Die App sendet kein Konto, keine Kennung und keine Nutzungsdaten. Links zu GitHub oder Hugging Face öffnen sich nur auf Klick im Browser. Nach der Ersteinrichtung funktioniert Therascript auch ohne Internet. Die vollständigen Angaben stehen in der [Datenschutzerklärung](https://adbstyle.github.io/therascripter/impressum.html#app-datenschutz).

## Entwicklung

### Voraussetzungen

- Node.js (LTS)
- Python 3.11+ und [uv](https://docs.astral.sh/uv/)
- Xcode Command Line Tools (`xcode-select --install`)
- [Homebrew](https://brew.sh)
- HuggingFace-Account mit `huggingface-cli login` (für die Pyannote-Modelle)

### Setup

```bash
# Dependencies installieren
npm install

# crispasr aus dem gepinnten Quelltext bauen (braucht cmake, rund 7 min) und das
# Standardmodell der Spracherkennung laden (Cohere Transcribe 2, ~1.5 GB)
scripts/setup-crispasr.sh --model

# whisper.cpp CLI + Whisper-Modell (bisheriger Standard, eine Version lang wählbar)
scripts/setup-whisper.sh --model

# Python-Sidecar (pyannote.audio) einrichten + Modell laden
scripts/setup-pyannote.sh --model

# flair NER in bestehende venv installieren + Modell laden
scripts/setup-ner.sh --model

# Swift Vision OCR CLI-Helper bauen
scripts/setup-vision-ocr.sh

# llama.cpp + Gemma 4 E2B GGUF (optional, für Zusammenfassungen)
scripts/setup-llama.sh --model
```

> **Hinweis:** Pyannote erfordert akzeptierte Nutzungsbedingungen für `pyannote/speaker-diarization-3.1` und `pyannote/speaker-diarization-community-1` auf HuggingFace.

### Befehle

```bash
npm run dev             # Electron-App mit Vite HMR starten
npm run build           # TypeCheck + electron-vite Build
npm run test            # Alle Tests ausführen (Vitest)
npm run test:watch      # Tests im Watch-Modus
npm run lint            # ESLint mit Cache
npm run format          # Prettier-Formatierung
npm run typecheck       # TypeScript-Prüfung (Node + Web)
npm run package         # Produktions-Build → macOS DMG (arm64)
npm run sidecar:build   # Standalone Python-Sidecar via uv bauen
npm run sidecar:deploy  # Sidecar bauen, packen und nach R2 uploaden
scripts/release.sh      # Versions-Bump → DMG → GitHub-Release (interaktiv)
```

## Architektur

### Electron-Prozesse

| Prozess  | Pfad             | Beschreibung                                       |
| -------- | ---------------- | -------------------------------------------------- |
| Main     | `src/main/`      | App-Lifecycle, IPC-Handler, CSP, Sicherheit, Tray  |
| Preload  | `src/preload/`   | Context Bridge mit Zod-validiertem IPC             |
| Renderer | `src/renderer/`  | React 19 + Tailwind CSS v4 UI                      |

### ML-Pipeline (Audio)

Streng sequenziell — immer nur ein Modell geladen:

1. **Python-Sidecar** — pyannote.audio Diarization
2. **crispasr** (Subprocess) — ASR mit Cohere Transcribe 2 (Q5_K, Metal GPU) auf den
   Sprachabschnitten, danach Alignment; Whisper Large V3 Turbo über whisper.cpp bleibt eine
   Version lang wählbar
3. **Python-Sidecar** — flair NER + Regex + Sperrliste → TipTap-Dokument
4. **llama.cpp** (Subprocess) — Optionale Zusammenfassung (Gemma 4 E2B, Grammatik-constrained)

### ML-Pipeline (PDF)

1. **pdfjs-dist** — Textextraktion pro Seite
2. **Swift CLI** — Apple Vision OCR für gescannte Seiten
3. **Python-Sidecar** — flair NER + Regex + Sperrliste → TipTap-Dokument
4. **llama.cpp** (Subprocess) — Optionale Zusammenfassung

> Schritt 4 wird übersprungen, falls kein Summarization-Modell aktiv ist — die Sitzung erreicht trotzdem den Review-Status, `summary` bleibt leer.

### Modell-Management

- Pro Pipeline-Schritt (ASR, Diarization, Summarization) ist ein Modell-Slot in `electron-store` aktiv
- Verfügbare Modelle stehen im Modell-Katalog (`src/main/services/ModelCatalog.ts`); Nutzer aktivieren / deaktivieren / löschen sie über Einstellungen → Modelle
- Update-Check lädt die signierte `manifest.json` von Cloudflare R2; App und Modelle werden als ein Update bereitgestellt (`userData/app-update`, `models/.update`) und beim Beenden nur durch Umbenennen getauscht — Modelle zuerst, App zuletzt, bei einem Fehler alles zurück

### Speicherung

- **better-sqlite3** — Sitzungen, Sperrliste
- **electron-store** — Einstellungen, aktive Modelle, Update-Status
- **ML-Modelle** — `~/.therascript/models/<typ>/` (persistieren über App-Updates)
- **PDFs** — `~/.therascript/pdf/`

## Tech-Stack

- **Frontend:** React 19, Tailwind CSS v4, TipTap 3 (ProseMirror), lucide-react
- **Desktop:** Electron 34, electron-vite
- **ASR:** CrispASR (Cohere Transcribe 2, Q5_K); whisper.cpp (Whisper Large V3 Turbo Q5_0) eine Version lang wählbar
- **Diarization:** pyannote.audio (`speaker-diarization-community-1`, optional `speaker-diarization-3.1`)
- **NER:** flair (`ner-german-large`, F1 ~92 %)
- **Summarization:** llama.cpp (Gemma 4 E2B QAT q4_0, Apache 2.0, GBNF-Grammatik)
- **OCR:** Apple Vision Framework (Swift CLI) mit Tesseract-Fallback
- **Datenbank:** better-sqlite3
- **Validierung:** Zod-Schemas für alle IPC-Channels
- **Testing:** Vitest, Testing Library, jsdom
- **Build:** electron-builder → DMG (arm64), Electron Fuses gehärtet, ad-hoc Codesignatur

## Projektstruktur

```
src/
  main/             # Electron Main-Prozess (IPC, ML-Orchestrierung, Tray, Update-Service)
  preload/          # Context Bridge + Zod-validiertes IPC
  renderer/         # React UI (Shell, Settings, Review-Editor)
  shared/           # Types + Zod-Schemas
python_sidecar/     # Python-Sidecar (pyannote + flair, dev venv + standalone build)
swift_cli/          # Swift Vision OCR Helper
scripts/            # Setup-, Build- und Release-Skripte
resources/          # Binaries (crispasr, whisper-cli, llama-cli, vision-ocr) + Libraries
tests/              # Vitest-Setup
docs/               # Produkt- und Plan-Dokumentation
```

## Dokumentation

Lebende Produktdokumentation in [`docs/product/`](docs/product/):

- [`architecture/`](docs/product/architecture) — Architektur-Übersicht, IPC-API, ML-Pipeline, Storage, Security
- [`features/`](docs/product/features) — Aufnahme, Transkription, Anonymisierung, Sperrliste, PDF-Import, Review-Editor, Zusammenfassung, Modell-Management, Einstellungen
- [`operations/`](docs/product/operations) — Development-Setup, Modell-Pipeline, Release-Prozess
- [`decisions/`](docs/product/decisions) — Architektur-Entscheidungen (ADRs)

Historische Planungsdokumente: [`docs/archive/`](docs/archive).

## Lizenz

[MIT](LICENSE). Lizenzen der mitgelieferten Drittsoftware und der Modelle: [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
