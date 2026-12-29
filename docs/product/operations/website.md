# Landing Page

Die Landing Page liegt unter `website/` und wird unter
<https://adbstyle.github.io/therascripter/> veröffentlicht. Sie ist statisch und funktioniert
ohne JavaScript. `site.js` schliesst das mobile Menü, öffnet bei einem Anker auf ein
`<details>` (oder in eines) dieses samt den umgebenden und hält ab 800 px im Akkordeon einen
Eintrag offen.

## Aufbau

- **Sticky Header auf allen Seiten:** Logo, Ankernavigation (Funktionen, Datenschutz, Fragen,
  Installation) und der Knopf «Kostenlos herunterladen» bleiben beim Scrollen sichtbar. Unter
  880 px wandert die Navigation in ein `<details>`-Menü, unter 560 px heisst der Knopf nur
  «Herunterladen». `scroll-padding-top` hält Anker-Ziele unter dem Header.
- **Download-Knöpfe** führen auf `installation.html`, damit Besucher:innen die macOS-Warnung
  beim ersten Start kennen. Direkt die DMG laden nur der Header-Knopf auf `installation.html`
  (Schritt 1 dort verweist auf ihn, die Seite hat keinen eigenen Download-Knopf) und der Knopf
  unter «In 3 Schritten startklar» – dort stehen die Schritte schon daneben.
- **Header und Footer** stehen ohne Build-Schritt in allen drei Seiten. Änderungen in
  `index.html`, `installation.html` und `impressum.html` gleich nachziehen; nur Ankerziele
  (`index.html#…` ausserhalb der Startseite), `aria-current` und das Ziel des Header-Knopfs
  unterscheiden sich.
- **Links aus der App** öffnen `installation.html#update` und `installation.html#schritt-1`
  (`src/shared/constants/website.ts`). Diese Anker nie umbenennen.
- **Startseite, Kurztext und Langtext:** Sichtbar steht nur ein Kurztext, der ausführliche Text
  steht wortgleich in einem `<details>` auf derselben Seite. Beim Kürzen den Langtext nicht
  umformulieren oder streichen.
- **Reihenfolge der Startseite:** Hero, drei Zeilen «Aufnehmen», «Prüfen», «Wiederfinden», das
  Akkordeon «Alles zur Person an einem Ort», Hinweise, Datenschutz, Installation, Fragen (fünf
  offen gelistet, der Rest unter «10 weitere Fragen»; die Zahl beim Ergänzen nachführen).
- **Akkordeon:** `<details name="mehr">`, ein Eintrag offen. Ab 800 px steht sein Bild rechts
  neben der Liste; `.tabs::after` hält den Platz frei. Die Zahl der Einträge steht in
  `grid-template-rows` (`styles.css`).
- **«In 3 Schritten startklar»** auf der Startseite ist die Kurzform der Installationsanleitung.
  Schritte und Fakten synchron halten mit `installation.html`, `scripts/release-install-guide.md`,
  README und `build/dmg-background.svg` (siehe [Release](release.md)).

## Veröffentlichung

`.github/workflows/publish-website.yml` läuft bei jedem Push auf `main`, der `website/**`
ändert, und bei Pull Requests:

1. **Lighthouse CI** (`website/.lighthouserc.json`): Startseite, Impressum und
   Installationsanleitung. Performance und Best Practices müssen mindestens 0.9 bzw. 0.95
   erreichen, Barrierefreiheit 0.95, SEO (ohne Impressum) 0.95. Grenzen: LCP unter 2 s, CLS
   unter 0.1.
2. **Deploy** nach `gh-pages` (nur auf `main`). Die Seite deployt unabhängig von App-Releases.

## Bilder und Animationen

Alle Bilder zeigen eine frei erfundene Demo-Sitzung (Epic #172). Echte oder pseudonymisierte
Patientendaten gehören nie in ein Bild, auch nicht zu Testzwecken.

| Datei in `website/assets/` | Inhalt | Entsteht mit |
| --- | --- | --- |
| `editor-{light,dark}.webp` | Hero: Editor mit Chips, Zusammenfassung und Seitenleiste | `capture.mjs stills` |
| `sprecher-{light,dark}.webp` | Transkript mit drei zugeordneten Personen als Sprechblasen | `capture.mjs stills` |
| `notiz-{light,dark}.webp` | Pseudonymisierte Notiz mit Übersicht | `capture.mjs stills` |
| `literatur-{light,dark}.webp` | Seite «Fachliteratur» mit Werken und Verknüpfungen | `capture.mjs stills` |
| `ki-{light,dark}.webp` | Einstellungen → KI-Verbindungen: Rechte pro Patientendossier | `capture.mjs stills` |
| `sitzungen-{light,dark}.webp` | Übersicht «Einträge» mit Filterleiste und Zeilen | `capture.mjs stills` |
| `dossiers-{light,dark}.webp` | Übersicht «Patientendossiers»; derzeit nicht eingebunden | `capture.mjs stills` |
| `dossier-{light,dark}.webp` | Patientendossier mit Zeitleiste und Stammdaten | `capture.mjs stills` |
| `suche-{light,dark}.webp` | Suchfenster: Dossier-Treffer und Fundstellen zu «Brunner»; derzeit nicht eingebunden | `capture.mjs stills` |
| `bedeutung-{light,dark}.webp` | Suchfenster: Treffer nach Bedeutung zu «Prüfungsangst» | `capture.mjs stills` |
| `aufnahme-{light,dark}.gif` | Aufnahme bis pseudonymisiertes Transkript | `capture.mjs aufnahme` |
| `editor-{light,dark}.gif` | Begriff markieren und in die Sperrliste aufnehmen; derzeit nicht eingebunden (auch `editor-*-ende.webp`) | `capture.mjs editor` |
| `pdf-{light,dark}.gif` | PDF-Import (Scan) bis pseudonymisierter Text | `capture.mjs pdf` |
| `*-ende.webp` | Endzustand jeder Animation, für reduzierte Bewegung | `build-gifs.sh` |
| `og-image.png` | Link-Vorschau (Logo, Name, Kernbotschaft) | `render-og-image.sh` |

Die Seite wählt die Variante per `<picture>`: `prefers-color-scheme` für hell/dunkel,
`prefers-reduced-motion` für das Standbild statt des GIFs. Die GIFs laufen in Schleife und
bleiben am Ende 5 s auf dem Endzustand stehen (`END_PAUSE` in `build-gifs.sh`): Ein GIF startet
beim Laden, und lazy lädt der Browser schon deutlich vor dem sichtbaren Bereich – einmal
abgespielt sähen Besucher:innen oft nur das Ende. Anhalten lassen sich die Animationen nicht;
die Abweichung von WCAG 2.2.2 ist bewusst akzeptiert (Epic #172), damit die Seite nicht von
Skripten abhängt.

### Alles in einem Lauf

```bash
npm ci    # nur in einem neuen Checkout oder Worktree
scripts/website/capture-all.sh /tmp/web
```

Das Skript baut die App, erzeugt die Rohdaten, startet die Demo-Instanz, spielt die Demo ein,
wartet auf die Vektoren der Suche, nimmt `stills`, `editor` und `pdf` auf, startet mit
Fake-Mikrofon neu für `aufnahme` und ruft `build-gifs.sh`. Es beendet nur die Instanz, die es
selbst gestartet hat. Läuft schon etwas auf CDP-Port 9224, bricht es ab.

- **Erneut aufnehmen:** Ein zweiter Lauf mit demselben Ordner behält Rohdaten und eingespielte
  Demo, nach einer UI-Änderung wird also nur neu gebaut und aufgenommen. Die Daten der Demo
  bleiben auf dem Tag des Einspielens. Nach Änderungen in `demo/` oder für neue Daten einen
  neuen Ordner nehmen.
- **Einzelne Schritte:** `STEPS="stills"` (auch `editor`, `pdf`, `aufnahme`, `gifs`),
  `SKIP_BUILD=1` überspringt den Build, `ONLY="notiz ki"` schreibt nur diese Standbilder.
- **Zweiter Worktree:** `resources/` und `python_sidecar/venv` sind gitignored.
  `DEMO_RUNTIME=<Checkout, der sie hat>` nutzt sie mit; die Python-Skripte und die App
  stammen aus dem Worktree. `npm ci` braucht es trotzdem.
- **Nach `npm test`** zuerst `npm run postinstall`: sonst passt better-sqlite3 nicht zu Electron.
- **Version im Bild:** Die Seitenleiste zeigt die Version aus `package.json`, die erst
  `release.sh` hochzählt. Für die veröffentlichte Seite nach dem Versionssprung aufnehmen.

Braucht macOS (`say`, `qlmanage`), Google Chrome, Node, ffmpeg, ImageMagick, `cwebp`, `zip`
und unter `~/.therascript/models` die Modelle samt Suchmodell. Ohne Suchmodell bricht der Lauf
ab (`ALLOW_NO_SEARCH_MODEL=1` macht weiter, `suche-*` und `bedeutung-*` zeigen dann eine
Fehlermeldung).

### Demo-Sitzung

Alle Quellen liegen in `scripts/website/demo/` und sind frei erfunden:

| Datei | Inhalt |
| --- | --- |
| `sitzungen.json` | Gesprächsskripte und wer spricht (`sprecher`) |
| `bericht.html`, `sperrliste.json` | Überweisungsbericht (PDF und Scan), Sperrliste |
| `dossiers.json` | Patientendossiers und die KI-Verbindung mit Rechten |
| `notizen.json` | Notizen; `bild: true` erscheint in `notiz-*` |
| `literatur/` | Zwei Artikel (PDF mit Lesezeichen) und ein EPUB, alle mit Inhaltsverzeichnis |

Die Namen müssen zu den Gesprächen und zum Bericht passen, sonst zeigen die Suchtreffer
widersprüchliche Vornamen.

- `write-settings.ts` schreibt die Einstellungen einer eingerichteten Installation: Modelle und
  Prüfsummen aus dem Katalog, keine Updates, Neuerungen gelesen.
- `start-demo-instance.sh` startet eine eigene Instanz mit eigenem Daten- und Settings-Ordner.
  `HOME` umzubiegen reicht nicht: Electron löst `app.getPath('home')` auf macOS nicht über
  `$HOME` auf, die App schrieb so in die echten Daten unter `~/.therascript`. Der Wrapper
  setzt die Pfade per `app.setPath`, bevor der Main-Prozess startet. Die Modelle kommen per
  APFS-Klon aus `~/.therascript/models`.
- `load-demo.mjs` spielt Sitzungen und PDFs ein, `extras.mjs` danach Dossiers, Sprecher,
  Notizen und Literatur. Die KI-Verbindung schreibt es mit `--db` direkt in die Datenbank,
  weil die App sie nur einer signierten KI-Anwendung gibt.
- Die Stimmen sind macOS-`say` «Anna», je Person in der Tonhöhe verschoben. Andere deutsche
  `say`-Stimmen (Reed, Flo, Rocko, Sandy …) waren für die Spracherkennung kaum verständlich.
  Wer als wer erkannt wird, entscheidet `extras.mjs` am Text; Warnungen im Log prüfen.
- `load-demo.mjs` und `capture.mjs` brechen ab, wenn die Instanz die echten Daten unter
  `~/.therascript` nutzt (`demo/guard.mjs`); `load-demo.mjs` zusätzlich, wenn sie schon
  Sitzungen hat.

### Aufnahme

- Das Fenster ist 1100 × 726 px (Seitenverhältnis wie die ausgelieferten 1600 × 1056).
- Die Aufnahme läuft über CDP mit echten Maus-Events auf der echten Oberfläche und findet
  Elemente über ihre Namen. Der Screencast enthält nur den Fensterinhalt; Ampel-Knöpfe und
  Mauszeiger blendet `capture.mjs` als Overlay ein. Die Lage der Ampel steht in
  `TRAFFIC_LIGHTS` und muss zu `trafficLightPosition` in `src/main` passen.
- «Zuletzt geöffnet» füllt sich nur durch echtes Öffnen, deshalb öffnet `stills` zuerst die
  Seiten.
- Die Animationen räumen ihre Sitzungen und Sperrlisten-Einträge danach wieder ab.

## Inhalte pflegen

- Aussagen zu KI-Anwendungen und zum Schutz der Daten stehen auf fünf Flächen (README,
  Startseite `#faq-ki`, `impressum.html#ki-verbindungen`, Einstellungen → Daten & Datenschutz, Ersteinrichtung);
  `privacy-statements.test.ts` prüft sie. Keine Aussage darf eine Übermittlung ausnahmslos
  ausschliessen.
- Jede Funktionsaussage muss auf die veröffentlichte App zutreffen. Bei UI-Änderungen
  Bilder neu aufnehmen.
- Die Grösse des Suchmodells («rund 0.43 GB») steht zweimal in `website/index.html` und kommt aus
  `src/shared/model-catalog.ts`: bei einem neuen Suchmodell dort und auf der Seite nachführen.
- Die Lizenzübersicht `THIRD_PARTY_LICENSES.md` im Repository-Root ist von der Seite
  verlinkt. Neue Modelle oder Abhängigkeiten dort nachführen.
- Nach einem neuen `og-image.png` den Cache-Buster `?v=N` am `og:image` erhöhen.
