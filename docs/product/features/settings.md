# Settings

The Settings view provides four tabs: **Sperrliste**, **Darstellung**, **Modelle**, and **Über**. It is implemented in `src/renderer/src/views/Settings.tsx`.

## Navigation

«Einstellungen» sits in the sidebar footer (Epic #192); it is marked `aria-current="page"` while a settings route is shown and carries a small dot while an automatic model adjustment has not been seen (#84). The app menu «Einstellungen…» (⌘,) and the tray open the Settings overview via `nav:openSettings`, also from a sub-page.

The sub-page is part of the route (`{ kind: 'settings', subpage }`), so ‹ / ⌘[ step back between sub-pages and the overview. `Settings` is controlled (`subpage`, `onSubpageChange`); the page heading «Einstellungen › Updates» is a breadcrumb whose first part opens the overview. Settings stays reachable during a recording.

## Tabs

The `Settings` component manages a local `currentTab` state of type `'sperrliste' | 'darstellung' | 'modelle' | 'ueber'`. Tabs are rendered as a horizontal nav bar with underline-style active indicator. The default tab on mount is `sperrliste`.

### Sperrliste (Blocklist)

Renders the `<BlocklistManager />` component. Provides full CRUD management of blocklist entries with 7 entity types: PERSON, ORT, DATUM, KONTAKT, ORGANISATION, MEDIZINISCH, SONSTIGES. Each entry has a term, a placeholder type, and a creation date. Entries are stored in better-sqlite3 and accessed via `window.api.blocklist.*` IPC calls.

See `src/renderer/src/components/BlocklistManager.tsx`.

### Darstellung (Appearance)

Renders the `<AppearanceSettings />` component. Currently contains a single setting: the theme toggle.

Three theme options are displayed as selectable cards in a horizontal row:

| Option | Label | Description |
|--------|-------|-------------|
| `light` | Hell | Immer heller Modus |
| `system` | System | Folgt der macOS-Einstellung |
| `dark` | Dunkel | Immer dunkler Modus |

The selected option is highlighted with a primary-colored border and background. Clicking a card calls `setTheme(option.id)` from the `useTheme` hook.

### Modelle (Models)

Placeholder tab — not yet implemented. Displays the text "Modell-Verwaltung — noch nicht implementiert" centered in the content area.

### Über (About)

Renders the `<AboutPage />` component. Sections displayed top to bottom:

1. **App logo and version** — `Therascript v{version}` with "Open Source (MIT-Lizenz)" subtitle.
2. **App update check** — "Nach Updates suchen" button triggers `checkNow()` from `useAppUpdate`. While checking, button text changes to "Prüfe...". If an update is available, a "Neue Version verfügbar — herunterladen" link appears that calls `openReleasePage()` (opens GitHub Releases in browser). If up-to-date, shows "Therascript ist aktuell".
3. **Local processing and internet note** — session contents never leave the Mac; the app connects only for model downloads and the version check (Cloudflare R2: IP address, time, requested file). Same core statement as the website FAQ «Wann verbindet sich TheraScript mit dem Internet?», the privacy statement (`website/impressum.html#app-datenschutz`), README and `FirstLaunchScreen` (Issue #162) — keep them in sync.
4. **Source code** — "Auf GitHub ansehen" button opens the GitHub repository.
5. **App data directory** — Shows `~/.therascript` path with an "Öffnen" button that reveals it in Finder via `window.api.system.openInFinder()`.
6. **Storage usage** — Displays "App + Modelle" and "Sitzungsdaten" sizes formatted via `formatBytes()`.
7. **System info** — macOS version, chip, RAM (GB), FileVault status (active / not active / unknown).
8. **Copy notice** (Issue #203) — Info box «Kopieren»: copying always yields the chosen view (pseudonymized: pseudonymized items as placeholders like `[PERSON 1]`, anything the pseudonymization missed stays; Klartext: the originals in place of the placeholders), and copied text leaves the app via the Mac's clipboard (other apps, Universal Clipboard); the same holds for the Markdown file of «Als Datei kopieren» (#246), of which only the latest stays in `~/.therascript/export/`. Same core statements as README («Kopieren und Zwischenablage»), website FAQ `#faq-kopieren` and `impressum.html#app-datenschutz` — keep them in sync.
9. **Data retention notice** — Info box «Daten»: the text of sessions and PDF documents stays until the user deletes it; recordings and original PDFs are deleted 24 hours after successful processing and kept until deleted if processing failed; content with a retention obligation belongs in the practice's legally authoritative software (#202). Same core statements as README, website (`#datenschutz`, FAQ «Wie lange bewahrt TheraScript meine Sitzungen auf?») and `impressum.html#app-datenschutz` — keep them in sync.
10. **Acknowledgments** — Lists key open-source dependencies: Whisper.cpp, pyannote.audio, flair, TipTap, Electron, pdfjs-dist, better-sqlite3.
11. **Uninstall** — "Therascript vollständig entfernen" button shows a `ConfirmDialog` listing what will be deleted (ML models, sessions, audio files, blocklist, settings). On confirm, calls `window.api.system.uninstall()`.

The about info is fetched once on mount via `window.api.system.aboutInfo()` which returns an `AboutInfo` object containing `version`, `dataDir`, `storageModelsBytes`, `storageSessionsBytes`, `osVersion`, `chip`, `totalMemoryGB`, and `fileVaultActive`.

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

## Update Indicator in the Sidebar

When an update needs attention (`updateNeedsAttention()` in `useAppUpdate.ts`: phase `ready`, `available` or `unsupported`), the sidebar footer (`SidebarFooter.tsx`) shows «Update bereit» / «Update verfügbar»; a click opens Settings → Updates (`UpdateSettings.tsx`). Otherwise it shows the current app version next to the feedback address. An update covers the app and the models as one operation (#167); see model-management.md «Update Flow».

## electron-store Keys

All settings are persisted via `electron-store` in `SettingsService.ts`. The store file is named `settings.json`.

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `activeModels.transcription` | `string` | `'whisper-large-v3-turbo'` | Active ASR model identifier |
| `activeModels.diarization` | `string` | `'pyannote-community-1'` | Active diarization model identifier |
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

## Key Source Files

- `src/renderer/src/views/Settings.tsx` — Tab container
- `src/renderer/src/components/AppearanceSettings.tsx` — Theme toggle UI
- `src/renderer/src/components/AboutPage.tsx` — About tab content
- `src/renderer/src/components/BlocklistManager.tsx` — Blocklist CRUD UI
- `src/renderer/src/contexts/ThemeContext.tsx` — ThemeProvider
- `src/renderer/src/contexts/themeTypes.ts` — ThemeContext and ThemePreference type
- `src/renderer/src/hooks/useAppUpdate.ts` — App update status hook
- `src/main/services/SettingsService.ts` — electron-store schema and defaults
- `src/main/ipc/settings-handlers.ts` — IPC handlers with nativeTheme sync
- `src/main/index.ts` — Startup theme sync and BrowserWindow backgroundColor
