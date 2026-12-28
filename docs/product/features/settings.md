# Settings

Settings is a window over the current page, not a page. It has nine sections, listed on its left: **Sperrliste**, **Darstellung** / **Modelle**, **KI-Verbindungen**, **Daten & Datenschutz** / **Updates**, **Neuerungen** / **Feedback**, **Über** (slashes mark the group borders).

## The window

- **Open:** «Einstellungen» and «Feedback senden» in the sidebar footer, the app menu «Einstellungen…» (⌘,) and the tray (`nav:openSettings`), the update card and the update chip of the title bar, and an incoming AI request. First launch has no app shell and therefore no settings.
- **Size:** 1024 × 800, centred in the whole app window. Smaller app windows shrink it, keeping 24 px at the sides and 32 px above and below. The scrim covers the whole app window, including the sidebar head and the title bar.
- **Close:** X, Esc, a click on the scrim (the drag areas of the app window stay: with the sidebar open its 44 px head and the top 16 px, collapsed the 44 px title bar), «Zur Aufnahme» in the recording pill, or ⌘K (which opens search).
- **State:** `stores/settingsWindow.ts` (`openSettings(section?)`, `closeSettings()`), in memory only. Without an argument the window shows the section last shown. It is not part of the page history: the page underneath stays mounted (scroll position, open editor, drafts), and ‹ › and ⌘[ ⌘] do nothing while it is open.
- **Navigation never closes it.** A recording start can change the page underneath while the window stays open. A finished PDF import does not: the window is a modal dialog, so there is no jump to the new card (see [pdf-import.md](pdf-import.md)).
- **Recording:** the window header shows «Aufnahme läuft», the duration and «Zur Aufnahme».
- **Dialogs:** `isModalDialogOpen()` counts the window itself, `isOtherDialogOpen()` only other dialogs, including those nested in the window. The window element has `[contain:layout]`, so a nested `DialogShell` covers only the window. A nested dialog or an open menu takes Esc first.
- **⌘, guard:** ⌘, does nothing while another dialog is open. With search open it closes search and opens the window.

## Sections

Every section starts scrolled to the top.

| Section | Component | Content |
|---|---|---|
| Sperrliste | `BlocklistManager.tsx` | Terms with placeholder type: add, edit, delete ([blocklist.md](blocklist.md)) |
| Darstellung | `AppearanceSettings.tsx` | «Erscheinungsbild»: Hell / System / Dunkel (see «Theme System») |
| Modelle | `settings/ModelsSettings.tsx` | Framed box per model group with switches, notice «Automatische Anpassung» ([model-management.md](model-management.md) «Settings → Models») |
| KI-Verbindungen | `ai/AiSettings.tsx` | Open requests, connections (rename and delete in the «…» menu), setup, what the AI application can read and change ([ai-connections.md](ai-connections.md)) |
| Daten & Datenschutz | `settings/DataPrivacySettings.tsx` | See below |
| Updates | `settings/UpdateSettings.tsx` | Switch «Automatische Updates» and the status row (model-management.md «Update Flow») |
| Neuerungen | `whatsnew/WhatsNewHistory.tsx` | Release highlights per version |
| Feedback | `settings/FeedbackSettings.tsx` | See below |
| Über | `AboutPage.tsx` | Logo and version, source code, system line, acknowledgments (`constants/acknowledgments.ts`), expandable with licence text |

The nav shows the number of open AI requests at «KI-Verbindungen», and a dot at «Modelle» (unconfirmed automatic adjustment) and «Updates» (update needs attention).

### Daten & Datenschutz

- «Auf diesem Mac»: app data directory with «Öffnen», storage used, FileVault («Aktiv», «Nicht aktiv», «Unbekannt»).
- «Im Detail», one open at a time: «Internetverbindung», «Wie TheraScript Daten schützt», «KI-Anwendungen und Schutz Ihrer Daten» (`shared/ai/disclosure.ts`), «Kopieren», «Aufbewahren und Löschen».
- «TheraScript vollständig entfernen» → «Entfernen …»: a `ConfirmDialog` listing what is deleted, then the native dialog.

These texts make the same statements as the README, the website (`#datenschutz`, FAQ), `website/impressum.html#app-datenschutz` and `FirstLaunchScreen` (Issues #162, #202, #203). Keep them in sync; `privacy-statements.test.ts` checks part of it.

### Feedback

The app prepares an e-mail and hands it to the Mac's mail program (`feedback:compose`); it sends nothing itself. Fields: kind (Problem, Idee, Frage), message (at most 1500 characters) and «Technische Angaben mitschicken» (app and macOS version, chip, RAM). The recipient address is shown only after an attempt. The draft stays in memory until the app quits (`stores/feedbackDraft.ts`).

## Theme System

### Architecture

The theme system spans three Electron processes:

1. **Main process** — Reads the saved `theme` setting at startup and sets `nativeTheme.themeSource` accordingly (`'light'`, `'dark'`, or `'system'`). When `createWindow()` runs, it checks `nativeTheme.themeSource` and `nativeTheme.shouldUseDarkColors` to compute a `backgroundColor` for the `BrowserWindow` (`#0f1117` for dark, `#ffffff` for light). This prevents a white flash when launching in dark mode.

2. **Preload/IPC** — `settings-handlers.ts` registers `settings:get` and `settings:set` IPC handlers. When the `theme` key is written, the handler also syncs `nativeTheme.themeSource` so native OS dialogs and future windows match.

3. **Renderer** — `ThemeProvider` (in `src/renderer/src/contexts/ThemeContext.tsx`) manages theme state:
   - On mount, reads the saved preference via `window.api.settings.get('theme')`.
   - Calls `applyTheme()` which toggles the `dark` CSS class on `document.documentElement` based on preference and `prefers-color-scheme` media query.
   - Listens for system theme changes via `matchMedia('(prefers-color-scheme: dark)')` — only acts when preference is `'system'`.
   - `setTheme()` updates local state, applies the CSS class, and persists via `window.api.settings.set('theme', preference)`.

The view setting (`viewMode`, Klartext vs. pseudonymized, Issue #203) deliberately does NOT follow this async pattern: the preload reads it synchronously (`viewMode:getSync`) so the first render already shows the chosen view — see `review-editor.md` «Klartext view».

### Type

`ThemePreference` is defined in `src/shared/types/index.ts` as `'light' | 'system' | 'dark'`.

### Context

`ThemeContext` is created in `src/renderer/src/contexts/themeTypes.ts` with a `ThemeContextValue` interface providing `theme` (current preference) and `setTheme` (setter). Components access it via the `useTheme` hook.

## Update Indicator

While an update needs attention (`updateNeedsAttention()` in `useAppUpdate.ts`: phase `ready`, `available` or `unsupported`), the sidebar shows a card above its footer (`shell/SidebarUpdateCard.tsx`):

| State | Card | Click |
|---|---|---|
| ready | «Update installieren», «Version X · startet neu» (models only: «Modell-Update · startet neu») | Installs |
| ready, during a recording | «Update bereit», «Nach der Aufnahme möglich» | None |
| install pending | «Update vorgemerkt», «Startet neu, sobald nichts mehr läuft» | None |
| installation failed (ready, with a message) | «Installation nicht gelungen», «Ansehen» | Opens Settings → Updates, installs nothing |
| installing | «Wird neu gestartet …» | None |
| available or unsupported | «Update verfügbar», «Version X ansehen» (models only: «Modell-Update ansehen») | Opens Settings → Updates |

With the sidebar collapsed, the title bar shows an update chip that opens Settings → Updates. An update covers the app and the models as one operation (#167).

## electron-store Keys

All settings are persisted via `electron-store` in `SettingsService.ts`. The store file is named `settings.json`.

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `activeModels.transcription` | `string` | `'cohere-transcribe-2'` | Active ASR model identifier (ADR-011; until v0.11.x `'whisper-large-v3-turbo'`). Existing installs keep their stored value until the one-time switch, see `asrDefaultGeneration` |
| `activeModels.diarization` | `string` | `'pyannote-suite'` | Active diarization model identifier |
| `activeModels.ner` | `string` | `'flair-ner-german-large'` | Active NER model identifier |
| `activeModels.ocr` | `string` | `'apple-vision'` | Active OCR model identifier |
| `firstLaunchDone` | `boolean` | `false` | Whether first-launch flow has completed |
| `consentReminderShown` | `boolean` | `false` | Whether the recording consent reminder was shown |
| `modelsDownloaded` | `boolean` | `false` | Whether all ML models have been downloaded |
| `theme` | `ThemePreference` | `'system'` | Theme preference: `'light'`, `'system'`, or `'dark'` |
| `sidebarOpen` | `boolean` | `true` | Sidebar of the app shown (Epic #192, title-bar button / ⌃⌘S) |
| `installedModelVersions` | `Record<string, InstalledModelVersion>` | `{}` | Tracks installed version info per model |
| `autoUpdate` | `boolean` | `true` | Automatic updates of app and models (#165, #167) |
| `appUpdate` | `PersistedUpdate \| null` | `null` | Selected update (app part, models, install journal) — see model-management.md |
| `startHiddenAfterUpdate` | `boolean` | `false` | Relaunch after an update with a hidden window (#164) |
| `asrDefaultGeneration` | `number` | none (on purpose) | Up to which generation the one-time switch of the ASR default is done; set once at start (existing install 0, new install current), see model-management.md «Background download of a new ASR default» |

## Key Source Files

- `src/renderer/src/components/settings/SettingsHost.tsx`, `SettingsWindow.tsx`, `SettingsNav.tsx` — the window
- `src/renderer/src/components/settings/SettingsUi.tsx`, `settingsStyles.ts` — shared parts of the sections
- `src/renderer/src/stores/settingsWindow.ts` — open state and section
- `src/renderer/src/contexts/ThemeContext.tsx` — ThemeProvider
- `src/renderer/src/contexts/themeTypes.ts` — ThemeContext and ThemePreference type
- `src/renderer/src/hooks/useAppUpdate.ts` — App update status hook
- `src/main/ipc/feedback-handlers.ts`, `src/shared/utils/feedbackMail.ts` — feedback e-mail
- `src/main/services/SettingsService.ts` — electron-store schema and defaults
- `src/main/ipc/settings-handlers.ts` — IPC handlers with nativeTheme sync
- `src/main/index.ts` — Startup theme sync and BrowserWindow backgroundColor
