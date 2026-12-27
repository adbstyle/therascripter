# Model Management

Therascript relies on four required models — Cohere Transcribe 2 (ASR), pyannote (diarization), flair NER (pseudonymization) and the search model (Epic #192) — that are downloaded on first launch and kept up to date via an R2-hosted manifest. App and model updates are one operation (#167, see [Update Flow](#update-flow--app-and-models-as-one-issues-164-165-167)).

Since v0.5 the ASR model (transcription) is **user-selectable** from a catalog. Since v0.12.0 the default is Cohere Transcribe 2 (runtime crispasr, [ADR-011](../decisions/011-cohere-transcribe-crispasr.md)), a required model. Whisper Large V3 Turbo and its High-German fine-tune stay selectable for v0.12.x as a way back and are removed in the next version. A Swiss-German fine-tune was offered until v0.10.0 and retired for its non-commercial license (CC BY-NC 4.0, #185); Swiss German comes out as High German (`-l de`) with every model. See [ASR Model Catalog](#asr-model-catalog) below.

## First Launch Flow

On startup, `App.tsx` calls `modelDownload:status` (which runs `checkModelsExist()`) to determine whether all models are present. If any model is missing, `modelsReady` is `false` and the app renders `FirstLaunchScreen` instead of the main UI. `deferrable` models (the search model) do not count here (#210 AK 3): an install without them opens normally, see [Search model](#search-model-epic-192).

### Disk Space Check

Before the user can start the download, `FirstLaunchScreen` calls `modelDownload:checkDiskSpace`. The handler in `model-download-handlers.ts` uses `statfsSync` against `~/.therascript/` and enforces a **6 GB minimum**, decimal like every size in the app (`MINIMUM_DISK_SPACE_BYTES = 6_000_000_000` in `src/shared/constants/disk-space.ts`; 5 GB until v0.11.x, raised for Cohere Transcribe 2; before the epic #192 audit it was 5 GiB). If disk space is insufficient, the screen shows an error with available vs. required space and asks the user to free space and restart.

**Sizes are shown in decimal units** everywhere in the app (`formatBytes` in `src/shared/utils/format-bytes.ts`: 1 GB = 10^9 bytes, like macOS Finder and all public texts) — first launch, Settings → Modelle, Updates, About, provenance and the «mindestens N GB» hints of the updater. The first-launch minimum is decimal too, so the error screen reads «Benötigt: 6.0 GB» like README and website; «Verfügbar» is rounded down to one decimal (`formatBytes(…, { floor: true })`), so a refusal never shows the same value on both lines. Invalid values (negative, NaN, infinite) read «—». The first-launch download of 3'044'519'897 bytes (Cohere 1'517'371'360 + pyannote 60'664'796 + NER 1'036'271'860 + search 430'211'881) reads «3.0 GB». The update's «5 GB must remain free» (`MIN_FREE_AFTER_DOWNLOAD`) is a separate rule and stays 5 GiB.

Why 6 GB is enough: models download one after another and every archive is deleted right after extraction, so the peak is reached while the last big archive is extracted. Cohere is a flat file (1.52 GB, nothing to extract). Cohere 1.52 GB + pyannote extracted ~0.13 GB + NER 1.04 GB packed + ~1.1 GB extracted ≈ 3.8 GB (NER step), or with NER extracted plus the search archive 0.43 GB and its 0.58 GB extracted ≈ 3.76 GB (search step). Even the sum of everything packed and extracted (~4.8 GB, upper bound) stays below the 6 GB minimum. Afterwards models take ~3.4 GB, plus the search index (up to ~0.7 GB at 2'000 sessions). Existing users keep Whisper for one version as well (+0.57 GB).

### Model Definitions

The required models are defined in `MODEL_DEFINITIONS` in `src/shared/model-catalog.ts` (single source of truth for URL, size and SHA-256):

| ID | Label | Download Size | Archive | Relative Path | Check Path |
|----|-------|--------------|---------|---------------|------------|
| `cohere-transcribe-2` | Cohere Transcribe 2 (ASR, `backgroundDownload`) | ~1.52 GB | No (flat `.gguf`) | `asr/cohere-transcribe-2-q5_k-v1.gguf` | `asr/cohere-transcribe-2-q5_k-v1.gguf` |
| `pyannote-suite` | Sprechererkennung (pyannote 3.1 + community-1) | ~61 MB | Yes (`.tar.gz`) | `diarization` | see catalog |
| `flair-ner-german-large` | Pseudonymisierung (flair-ner-german-large) | ~1.04 GB (v3, fp16) | Yes (`.tar.gz`) | `ner` | `ner/hf/hub/models--xlm-roberta-large` |
| `embeddinggemma-2-text` | EmbeddingGemma 2 (search, `deferrable`, on R2 since 2026-11-15) | ~430 MB | Yes (`.tar.gz`) | `search-embeddinggemma-2-text-v1` | `search-embeddinggemma-2-text-v1/READY` |

The NER check path deliberately points at the **v2-only** `hf/` tokenizer subtree (not the model payload): v1 installs (≤ 0.8.5, without `hf/`) read as "not installed", so the first-launch gate re-downloads the current tarball, which tar-merges over the existing `ner/`. The bootstrap reconciler shares this definition and clears the `ner` slot on such installs; `startModelDownload()` re-runs the reconciler after a successful download to re-promote the slot in the same session, and inverse repairs (X → null → X) collapse the pending reconcile event so the upgrade shows no "Modell entfernt" banner.

Total download: ~3.0 GB (combined archive sizes; `FirstLaunchScreen` sums the catalog, so it always shows what it will load; a future model with `published: false` is not counted). On disk afterwards: ~3.4 GB (existing users keep Whisper for one version, +0.57 GB). v2 installs keep counting as installed (same check path) and get v3 offered as a dismissible model update via the manifest. All downloads come from the Cloudflare R2 CDN at `https://pub-f6971d643e3a464ba6977c0816c43e50.r2.dev/`.

### Model Paths

All models live under `~/.therascript/models/`:

```
~/.therascript/models/
  asr/
    cohere-transcribe-2-q5_k-v1.gguf
    ggml-large-v3-turbo-q5_0.bin        (existing installs / way back, v0.12.x only)
  diarization/
    models--pyannote--speaker-diarization-3.1/
    ...
  ner/
    models/
      ner-german-large/
    hf/
      hub/
        models--xlm-roberta-large/
    ...
  search-embeddinggemma-2-text-v1/
    READY
    ...
```

crispasr's Metal shader cache lives outside `models/`, in `~/.therascript/cache/ggml-metal/<commit>/`.

The `getModelsDir()` function returns `join(getDataDir(), 'models')` where `getDataDir()` resolves to `~/.therascript/`.

### Download Process

1. User clicks "Download starten" in `FirstLaunchScreen`.
2. `startModelDownload()` iterates over `MODEL_DEFINITIONS` sequentially.
3. For each model:
   - **Skip** if `checkPath` already exists (supports resume after partial downloads).
   - **Download** via `downloadFile()` from `DownloadService.ts` with progress callbacks. Flat files download directly to the target path; archives download to a temporary `.tar.gz` file.
   - **Verify** SHA-256 hash via `verifyFileSha256()`. On mismatch, the downloaded file is deleted and an error is shown.
   - **Extract** archives via `extractTarGz()` into the `relativePath` directory.
4. On completion, `modelsDownloaded` is set to `true` in electron-store and `FirstLaunchScreen` calls `onComplete`.

The search model is loaded last. If only it fails (any reason except an abort), `startModelDownload()` logs it, continues and still sends `complete` — the app opens and the `ModelProvisioner` takes over (`modelDownload:start` kicks it after the download). Download, verification and extraction share one core, `installCatalogModel()`. A `.partial` of full length is verified and taken over (or deleted if too large or wrong), and an HTTP 416 on the range request deletes the `.partial` and retries once without range — otherwise every attempt would fail the same way. The core returns a reason (`network | server | disk-space | checksum | extract | unknown | aborted`) instead of throwing. Errors of the connection itself start with `Verbindung fehlgeschlagen: ` (`download-errors.ts`) and always count as `network`, also an `EPERM` from a firewall, which would otherwise look like a file error. Node reports a failed connection to a host with IPv4 and IPv6 addresses as an `AggregateError` with an empty message, so every error text goes through `errorText()` (`src/main/utils/error-text.ts`), which names the inner causes. The first-launch screen and Settings show `network` and `server` as a sentence (`downloadFailureText`), the technical text with addresses goes to the log.

### Progress UI

`FirstLaunchScreen` displays:
- Per-model progress bars during download (percentage-based).
- Status text for extracting ("Wird entpackt...") and verifying ("Wird uberpruft...") phases.
- Overall progress bar showing `overallDownloaded / overallTotal` across all models.
- On error: error message with a "Erneut versuchen" (retry) button. A resume hint tells users the download continues on next launch.

Progress is pushed from the main process to the renderer via `modelDownload:status` IPC events using `BrowserWindow.webContents.send()`.

### Abort Handling

`ModelDownloadService` maintains an `abortSignal` object. If the app is closed during download, the next launch detects missing models and re-enters `FirstLaunchScreen`. Already-downloaded models are skipped (checked via `checkPath` existence). Partial flat-file downloads use a `.partial` suffix for tracking via `getAlreadyDownloadedBytes()`.

## Search model (Epic #192)

The search model (`embeddinggemma-2-text`, group `search`) is **required but `deferrable`**: «Pflicht bei der Ersteinrichtung, aber kein Aussperren».

- **No `activeModels` slot.** There is exactly one search model; it is neither activated nor deleted. `getActiveModelIdBelief('search')` is `null`, the reconciler and `retireObsoleteModels` skip slot handling for it, `deleteModel` and `downloadSingleModel` refuse it, and the `modelCatalog:*` IPC accepts only slot groups (`SlotModelGroupSchema`). Everything that maps a group onto a slot is typed `SlotModelGroup`, so a future slot-less group shows up as a compile error.
- **Location:** `getSearchModelLocation()` → `~/.therascript/models/search-embeddinggemma-2-text-v1/` (`READY` is the last file of the tarball and the `checkPath`). In development (`app.isPackaged === false`) `THERASCRIPT_SEARCH_MODEL_DIR` overrides the directory. A model at the `checkPath` counts as installed regardless of `published`.
- **`published: false`** keeps the entry out of all runtime access until the artifact is on R2 (see `docs/product/operations/model-pipeline.md`, «Publishing a new model»). The state is then `unpublished` («Noch nicht verfügbar»).
- **`ModelProvisioner`** (`src/main/services/ModelProvisioner.ts`, wiring in `search-model-provisioner-deps.ts`): starts after retire/reconcile and again after the first-launch download; never during first launch (`checkModelsExist()` false) and never starts an attempt during a recording or processing (rechecks every minute; a running download continues). Single flight. Before downloading it checks free space (`modelStagingBytes` = 2.5 × archive ≈ 1.1 GB). Retries after 1, 5 and 30 minutes (`retry-scheduled{reason, nextAttemptAt}`), afterwards `failed{reason}` with a silent retry every 6 hours; «Erneut versuchen» (`search:retryModel`) tries immediately and restarts the ladder. States: `ready | waiting{reason: busy | setup | starting, nextAttemptAt?} | downloading{progress} | retry-scheduled | failed | unpublished` — `downloading` only once a download really runs; while a recording/processing runs it shows `waiting busy` with the next check time. Reasons `network | server | disk-space | checksum | extract | unknown` (`server` = HTTP 4xx/5xx) with German texts in `src/shared/search-model-texts.ts`. Every change is pushed as `search:availabilityChanged`. After the Mac wakes up (`powerMonitor` `resume`) an attempt that became due during sleep runs at once. `stop()` also ends a running `tar` (`abortExtraction`, only for the provisioner); the archive stays and the next attempt extracts it without downloading again — and since `READY` is the last tar entry, a half-extracted model never counts as installed.
- **Not work in the sense of updates (#210 AK 7):** it does not use the global download signal, so `WorkGuard.currentWork()` ignores it and an update never waits for it. Quitting (also for an update swap) stops it in `runQuitCleanup` (`stopModelProvisioners`); the next start resumes from the `.partial`, and if the update already brought the model, the leftover archive/`.partial` is removed.
- **Updates:** an app that does not know the search model gets it from a manifest with `required: true` + layout as `kind: 'new'` in the same update (`selectBundle`). An app that provisions it itself passes `selfProvisionedIds`, so a missing search model never comes as `kind: 'new'` there (no double download); a new version of an installed one comes as a normal `update`.
- **One class, one instance per model.** `ModelProvisioner` is generic (log name per instance); `search-model-provisioner-deps.ts` wires the search model, `model-provisioners.ts` one instance per catalog entry with `backgroundDownload: true` (Cohere Transcribe 2, see [Background download of a new ASR default](#background-download-of-a-new-asr-default)). Both register in one list: `startModelProvisioners()` starts them in order (search model first), `stopModelProvisioners()` ends them all. They never download side by side: while one runs `installCatalogModel` (`provisionerInstall` counts it), every other one waits with `waiting{reason: 'queued'}` («Wird geladen, sobald das Modell fertig geladen ist, das gerade heruntergeladen wird.») and checks again a minute later; a recording or processing still wins (`busy`).
- **Settings → Modelle** shows a row «Suchmodell» (`SearchModelCard.tsx`): ready / loading with `role="progressbar"` / next attempt at … with reason / failed with reason + «Erneut versuchen» / not yet available. The status line is a polite live region; it changes only with the state, not with every percent.

## R2 Manifest

### URL and Format

The manifest is fetched from:

```
https://pub-f6971d643e3a464ba6977c0816c43e50.r2.dev/manifest.json
```

Parsed by `parseManifest()` (`src/shared/validation/model-update-schemas.ts`) after the signature check. Entries are validated one by one — an invalid model or app entry is dropped and logged, the rest of the manifest stays usable (a new model group must not stop all updates):

```typescript
{
  generatedAt: string,            // ISO timestamp
  latestAppVersion?: string,      // semver
  app?: { version, url, sha256, sizeBytes },   // DMG of the newest release (#163)
  models: [                       // at least 1 entry
    {
      id: string,                 // a-z, 0-9, '-', '.'
      version: string,            // informational date, e.g. "2026-10-12"
      label: string,
      url: string,                // https only (#167 AK 7)
      sha256: string,             // 64-char hex — the only update trigger
      sizeBytes: number,
      minAppVersion?: string,     // first app version the artifact fits (#163)
      // Layout (#167) — lets an older app stage a model its own catalog does not know:
      relativePath?: string,      // below models/, safe segments only (no '..', no hidden dirs)
      checkPath?: string,         // equals or lies inside relativePath
      archive?: boolean,          // tar.gz into its own top-level folder
      group?: string,             // free text on purpose
      required?: boolean
    }
  ]
}
```

`buildManifest()` (`src/shared/update-manifest.ts`, called by `scripts/manifest-from-catalog.ts`) always writes the layout from the release's catalog. Older apps (≤ v0.9.x) strip the layout fields (zod drops unknown keys) and keep working.

### Fetch Details

- Uses Node.js `https.get` with a **15-second timeout**.
- Response body is capped at **100 KB** (guard against oversized responses).
- Errors are logged and otherwise ignored — the app continues without update information. `AppUpdateService.handleCheckFailed()` records the failure so Settings → Updates says «Die Suche nach Updates ist nicht gelungen» instead of «aktuell» (also for an invalid signature); «aktuell» appears only after a successful check (`checkedAt`).

### Caching Strategy

The manifest is fetched fresh on each check (start, every 4 hours, «Nach Updates suchen»). What survives a restart is the selected update itself (`appUpdate` setting, see below), not the manifest.

## Update Flow — App and Models as One (Issues #164, #165, #167)

The app updates itself without Developer ID (ADR-009). App and model updates are **one operation with a single restart** (#167): `AppUpdateService` (`src/main/services/AppUpdateService.ts`, platform access injected via `app-update-deps.ts`) owns the state; the renderer only displays it. There is no separate model-update flow any more (the former `UpdateBanner`, `ModelUpdateScreen`, `pendingModelUpdates`, «Diese Version überspringen» and the `modelUpdate:*` IPC channels are gone).

### Signed manifest

`checkForUpdates()` fetches `manifest.json` as raw bytes, then `signatures/<sha256 of the bytes>.json`, and verifies the Ed25519 signature against `UPDATE_SIGNING_KEYS` (`fetchVerifiedManifest`). Without a valid signature there are **no** app or model updates. Checks run at start, every 4 hours and on «Nach Updates suchen» (single-flight). Before handing over, the check heals legacy `installedModelVersions` entries with an unknown sha256 (`''`, from `migrateInstalledVersions`) by hashing flat model files. The whole manifest goes to `AppUpdateService.handleManifest()`.

### What belongs to an update

`selectBundle()` (`src/shared/update-bundle.ts`, pure) computes the update from the manifest and the local state:

- **App:** the manifest's `app` if strictly newer **and** the app can replace itself. Otherwise the app part is dropped and shown as «von Hand» (`manualVersion`, guide button) — model parts still install.
- **Model updates:** every manifest model whose `checkPath` exists on disk and whose installed sha256 differs (legacy `''` counts as different). Optional models that are not installed are never offered.
- **New required models (AK 4):** a `required` model that is not on disk comes along **only together with a new app** — the new version would otherwise start into the first-launch screen.
- **Compatibility (AK 6):** a model with `minAppVersion` above the version after the update (new app version, else the running one) is skipped. A model for a newer app thus only comes with that app.
- **Layout:** manifest layout first, else the local catalog's. Without a new app the layout must equal the local one (the running app must find the model). A model is skipped if its folder equals, contains or lies inside another model's folder (an archive swap replaces its whole folder). Retired ids (`RETIRED_MODELS`) never come back.

The update is identified by `bundleKey()` (app version/sha + sorted `id@sha256`); a changed key replaces a waiting or downloading update, already staged parts are reused. Nothing is selected before the first-launch download is complete (`checkModelsExist()`) or in the dev build (a relaunch would kill the dev server). Downloading or deleting a model in Settings → Modelle recomputes the update (`handleModelsChanged()`); a Settings download pauses staging first (`withStagingPaused()`, strictly one download at a time) and staging resumes afterwards.

### Staging (restart-proof)

Parts are staged one after another, app first:

- **App:** DMG download → sha256 vs. signed manifest → `hdiutil attach` on a private mount point → `ditto --noqtn` into `userData/app-update/<version>/` → `hdiutil detach` → check version, `codesign --verify --deep --strict` and the Designated Requirement (`identifier "com.therascript.app"`, #161).
- **Models** (`src/main/services/model-staging.ts`): into `~/.therascript/models/.update/<sha256>/` — on the same volume as the models (the swap is a rename), outside the legacy `models/.staging` that `cleanupIncompleteUpdates()` still wipes at every start. Download (`artifact.tar.gz|.bin`, resumes via `.partial` after a restart) → sha256 vs. signed manifest → archive: `/usr/bin/tar` via `runSubprocess` (abortable) into `payload.tmp/`, reject symlinks pointing outside the tree, require `checkPath` inside → rename to `payload`. «Staged» means `payload` exists; the folder is content-addressed, a new version lands elsewhere by itself.

Legacy (pre-#167): `cleanupIncompleteUpdates()` still deletes `models/.staging` and restores a model from `models/.backup` after an interrupted swap of the old model-update flow — needed once for installations updating from v0.9.x; remove after a few releases. `migrateInstalledVersions()` seeds `installedModelVersions` for models already on disk (`version: 'pre-update'`, `sha256: ''`).

Disk space (NFR 1): `diskNeedBytes` = app × 5 + archive model × 2.5 + flat model × 1 (only parts not yet staged), checked against the free space of both the app work dir and the models dir. Manual: need must fit, else «Nicht genügend Speicherplatz … mindestens N GB». Automatic (AK 8): 5 GiB must remain free afterwards (N in the hints is rounded up in decimal GB), else a hint naming the space.

### Phases

| Phase | Meaning |
|---|---|
| `idle` | no update known — up to date, not yet checked or last check failed (`checkedAt`, `checkFailed`) |
| `available` | update known, not fully staged (auto-update off, too little space — with a hint naming the space needed — or a failed background download); always shown by the sidebar card |
| `downloading` | staging of all parts (see above); progress weighted by size |
| `ready` | all parts staged and verified; persisted in the `appUpdate` setting so a restart keeps it |
| `unsupported` | only a new app version that cannot replace itself (not in `/Applications` or `~/Applications`, App Translocation, DMG volume, no write permission or foreign owner) → hint with the website installation guide |

`AppUpdateState` carries `version` (app part, `null` = model-only update), `sizeBytes` (total download, AK 3), `appSizeBytes`, `models[]` (`label`, `sizeBytes`, `kind: 'update' | 'new'`), `diskNeedBytes`, and `manualVersion`/`unsupportedReason` for an app part that needs a manual install.

A background download stays invisible while it runs; if it fails, the update shows up as `available` without an error text (retry at the next check, or download by hand). A download interrupted by quitting resumes at the next start. A manual download shows progress, can be cancelled and reports errors. A newer version replaces a waiting or downloading one.

Cancelling aborts the running step (`AbortSignal` into download, `hdiutil`, `ditto`, `codesign`); the next run waits until the cancelled one has detached its DMG (`lastRun`), so two runs never share a mount point or staging folder. Folders are deleted by first renaming them to `<name>.deleting-<ts>` (atomic) and then running `/bin/rm` in the background via `runSubprocess` — a download starting right after a replacement can never land in a folder that `rm` is still emptying. `init()` sweeps leftover `.deleting-` folders.

### Installing

- **Triggers:** click on the sidebar card (`SidebarUpdateCard`), in Settings → Updates or in the menu-bar item «Version X installieren» / «Modell-Update installieren» (same label as the button, `shared/utils/updateTitle.ts`); automatically after 10 minutes without input (`powerMonitor.getSystemIdleTime`, checked every minute) or when the app quits — the latter two only with automatic updates on.
- **Never interrupt work:** `WorkGuard.currentWork()` (recording, running **or pending** task — `TaskQueueService.hasWork()`, model download in first launch or Settings) is checked immediately before installing. A click during work marks the install as pending; it runs as soon as nothing is busy. The quit decision is taken at the very beginning of `before-quit`, before the recording cleanup.
- **Swap (only renames, NFR 5):** after the ordered shutdown (queue stopped, DB closed), first the models — per model `models/<relativePath>` → `models/.update/backup/<id>`, `payload` → `models/<relativePath>` (`swapModelsIn`) — then the app: `Therascript.app` → `.Therascript-previous.app`, staged copy → `Therascript.app`. The app swap is the commit point. If any rename fails, everything is renamed back (`rollbackModels`, decided purely from the disk state, idempotent) — app and models stay at the previous state (PC 2). A model-only update relaunches as well (AK 2). Then `app.exit(0)` (with `app.relaunch()` for a click/idle install). **Not `app.quit()`:** after renaming its own bundle macOS aborts a regular termination and the process lingers (measured on the packaged app). Quit incl. swap: ~150 ms. While quitting the update is frozen — a late check must not clear what is being installed.
- **Hidden window:** if the window was hidden, `startHiddenAfterUpdate` makes the relaunch start with `show: false` and ignore the launch `activate` event.
- **Next start:** `init()` evaluates the journal (`installAttemptedAt`) against the disk: app version reached **and** every model swapped in (`payload` gone, `checkPath` present) → success: only now the new model versions go into `installedModelVersions`, staging, model backups and the previous bundle are removed (via `/bin/rm` — Electron's `fs` treats `app.asar` inside a bundle as a virtual directory and silently deletes nothing). Otherwise (failed swap, crash in the middle) → `rollbackModels`, status «nicht gelungen … automatisch erneut», the update stays ready. After `MAX_SILENT_INSTALL_ATTEMPTS` (3) failures it installs only on click — no endless idle-restart loop. The persisted update is then re-validated against today's state (app updated by hand, model deleted → that part drops out). If the app now cannot replace itself (e.g. started from the DMG), the app part becomes «von Hand», so no swap is attempted on every quit. `migrateInstalledVersions()` runs **before** `init()`: otherwise the success path would write versions first and the migration would skip the legacy models.

### Automatic updates (#165)

Setting `autoUpdate` (default `true`, also for existing installations via electron-store defaults) — covers app **and** models. Off: no automatic download or install (also not on quit); checks continue and updates are shown; an update already downloaded stays installable; a running background download is cancelled. An update can be postponed but not skipped (#167 AK 5) — there is no dismiss any more; the former `dismissedManifestVersions` and `pendingModelUpdates` settings are deleted at start, so a previously skipped model is offered again once. UI: Settings → Updates (`UpdateSettings.tsx`, `Toggle.tsx`); whenever `updateNeedsAttention()` (`useAppUpdate.ts`, also used for the dot in the settings nav) is true — phase `ready`, `unsupported` or `available` — the sidebar shows `SidebarUpdateCard`. In `ready` a click installs; in `available` / `unsupported` it opens Settings → Updates, and so does a `ready` update whose installation failed («Installation nicht gelungen», so that the message is read first). While recording a `ready` update cannot be clicked. The title-bar chip «Update bereit» / «Update verfügbar» appears only with the sidebar collapsed and opens Settings → Updates.

## electron-store Keys

| Key | Type | Purpose |
|-----|------|---------|
| `modelsDownloaded` | `boolean` | Set to `true` after first-launch download completes |
| `installedModelVersions` | `Record<string, { version, sha256, installedAt }>` | Tracks installed model versions for update comparison |
| `autoUpdate` | `boolean` | Automatic updates of app and models (download + install), default `true` (#165, #167) |
| `appUpdate` | `PersistedUpdate \| null` | The selected update: app part (incl. staged path), models with layout, install journal, failure count (#164, #167; the pre-#167 app-only shape is read and migrated) |
| `startHiddenAfterUpdate` | `boolean` | Start the relaunched app with a hidden window (#164) |
| `asrDefaultGeneration` | `number` (no default) | Up to which generation the one-time switch of the ASR default is done; existing installs (`modelsDownloaded`, or the Whisper model in the slot is on disk) start at 0, all others at `ASR_DEFAULT_GENERATION` (an aborted setup with Whisper in the slot gets Cohere in the slot) |

## IPC Channels

### Model Download (First Launch)

| Channel | Direction | Purpose |
|---------|-----------|---------|
| `modelDownload:status` | handle | Returns `{ modelsReady, models[] }` |
| `modelDownload:checkDiskSpace` | handle | Returns `{ sufficient, availableBytes, requiredBytes }` |
| `modelDownload:start` | handle | Starts sequential model download |
| `modelDownload:status` (event) | send | Pushes `ModelDownloadStatus` progress to renderer |

### Search model

| Channel | Direction | Purpose |
|---------|-----------|---------|
| `search:open` | handle | Returns `SearchAvailability` (`{ model: SearchModelState, semantic }`; `semantic` = processing/search process, PR S4) and starts preloading the search model |
| `search:retryModel` | handle | «Erneut versuchen»: waits for the attempt, returns `SearchAvailability` |
| `search:availabilityChanged` | send | Pushes every change of `SearchAvailability` |

### App Updates

| Channel | Direction | Purpose |
|---------|-----------|---------|
| `appUpdate:getState` | handle | Current `AppUpdateState` |
| `appUpdate:check` | handle | Manifest check (app + models), returns the state |
| `appUpdate:download` / `appUpdate:cancelDownload` | handle | Manual download with progress |
| `appUpdate:install` | handle | Install now (relaunch) or mark as pending while work runs |
| `appUpdate:setAutoUpdate` | handle | Toggle automatic updates |
| `appUpdate:openInstallGuide` | handle | Website installation guide (fallback when the app cannot replace itself) |
| `appUpdate:state` | send | Pushes every state change |

## ASR Model Catalog

Since v0.5, the ASR model is user-selectable. `ModelDefinition` has two categorization fields:

- **`group`**: `'asr' | 'diarization' | 'ner' | 'search' | 'summarization'` — drives which helpers apply (`getAsrModels()`, `getRequiredModels()`).
- **`isRequired`**: required models are downloaded automatically on first launch and cannot be deleted (`deleteModel` refuses them, the UI shows no delete action). Required are `cohere-transcribe-2`, `pyannote-suite`, `flair-ner-german-large` and `embeddinggemma-2-text`. The Whisper models are optional and deletable in v0.12.x; deleting them removes the way back.

### First-Launch Scope

`checkModelsExist()` delegates to `checkRequiredAndActiveAsrExist(activeAsrId)`, which requires **only** the required models **plus** the active ASR model (`activeModels.transcription` in electron-store) to be present. A required model of a slot group blocks first launch only while the group has no installed active model: a new install downloads Cohere there, an existing install with an installed Whisper does not (Cohere then comes in the background). If the slot holds a Whisper model that is not on disk (e.g. the models folder was removed), `getModelsToLoadOnFirstLaunch` replaces it with the default, so first launch never downloads Whisper and Cohere. Optional ASR alternatives are downloaded on demand via Settings → Models.

### Available ASR Models

| ID | Languages | Size | Use case |
|---|---|---|---|
| `cohere-transcribe-2` (default, required) | German | 1.52 GB | German and Swiss German (output High German), word timestamps from the model; runtime crispasr (ADR-011). |
| `whisper-large-v3-turbo` | Multilingual | 574 MB | Former default. Fallback for v0.12.x, removed in the next version. |
| `whisper-large-v3-turbo-german` | High German | 574 MB | Fine-tune for standard German (base: primeline/whisper-large-v3-turbo-german, Apache 2.0). Fallback for v0.12.x, removed in the next version. |

**Retired:** `whisper-large-v3-turbo-swiss` (CC BY-NC 4.0, not usable in paid therapy practices). `retireObsoleteModels()` deletes the file on the first start of the new version and clears the slot. Because ASR is a required group, the reconciler then activates an installed successor (the default, Cohere Transcribe 2, first) — or, without any installed ASR model, the first-launch screen downloads the default (`getModelsToLoadOnFirstLaunch`) and the reconciler activates it afterwards. Either way the reconciler completes the pending `model-retired` event with the successor instead of adding a `default-promoted`, so the user sees one notice.

### Background download of a new ASR default

Cohere Transcribe 2 (`cohere-transcribe-2`, `runtime: 'crispasr'`) carries `backgroundDownload: true`: a required model of a group **with** slot that must not lock out existing users. Published and the ASR default since v0.12.0 (ADR-011).

- **First launch only without an installed active model:** `getModelsToLoadOnFirstLaunch` skips a required model of a slot group while that group has an installed active model (ASR: the active model's `checkPath` exists; other groups: `getActiveModelId(group)` is set). Existing users with an installed Whisper therefore never see the first-launch screen because of it; a new install has no ASR model and downloads it there.
- **Background download:** a `ModelProvisioner` instance per `backgroundDownload` model (`model-provisioners.ts`), same rules as for the search model (no attempt during recording or processing, not work for the WorkGuard, retries, stop on quit). «Installed» means verified: the file at the `checkPath` **and** an `installedModelVersions` entry with the catalog sha256 (`isModelVerified`) — the download renames the `.partial` before the sha check, a crash in between would otherwise leave an unchecked file. A complete file without the entry (placed by `setup-crispasr.sh --model`) is verified by `installCatalogModel` without downloading it again. Leftovers of a flat file are only its `.partial`.
- **Updates:** `selfProvisionedIds` holds every published model with `deferrable` or `backgroundDownload` (`isSelfProvisioned`), so an app that loads Cohere itself never gets it as `kind: 'new'`; an older app gets it with the new app in the same update. The flat file goes next to the Whisper file in `asr/` (swap and rollback rename only that file). When a provisioner reports `ready`, `handleModelsChanged()` recomputes a prepared update.
- **One-time switch of the default (`applyAsrDefaultSwitch`, `src/shared/constants/asr-default.ts`):** the counter `asrDefaultGeneration` in electron-store says up to which generation the switch is done (`ASR_DEFAULT_GENERATION`, currently 1). `initSettings` sets it once: an existing install (`modelsDownloaded` true, or the Whisper model in the slot is on disk — settings gone but models kept; rewriting the slot would lock it behind the first-launch screen) gets 0, every other install the current generation (no notice — it gets the default directly). An aborted first launch of an older version (electron-store wrote the old default, so Whisper is in the slot without `modelsDownloaded`) counts as a new install: its slot is rewritten to Cohere. The switch runs after the task-queue recovery on start, after a provisioner reports `ready` and after the first-launch download (`runAsrDefaultSwitch` in `model-provisioners.ts`). It switches from both Whisper models (`ASR_DEFAULT_SWITCH.from`, `isAsrSwitchSource`) — the High-German fine-tune is worse than Cohere on every measured set, so there is no exception for it (ADR-011); any other active model only raises the counter. It waits while Cohere is missing or unverified, and while a recording or processing runs or waits (retry every minute) — the transcription step reads the active model when it starts, a queued session must not change its runtime half-way. After the switch the counter is current: a user who switches back stays on Whisper. The switch writes a reconcile event with reason `default-changed` («Neues Standardmodell aktiviert — das bisherige bleibt installiert, Sie können unten zurückwechseln») and pushes `modelReconcile:changed` and `modelCatalog:changed`, so an open window shows the dot, the banner and the new active model at once (a finished background download also pushes `modelCatalog:changed`, Settings → Modelle reloads its lists). The reconciler never folds a `default-changed` event away as a round trip. A later way back (patch release) raises the generation and swaps `from`/`to`.

### Settings → Models

The section «Modelle» of the settings window renders `components/settings/ModelsSettings.tsx`. The component:

- Lists the models per group (Spracherkennung, Sprechererkennung, Pseudonymisierung, Suche, Zusammenfassung) as one framed box per group (`ModelGroupBox`, `ModelRow`; required model first, then catalog order), with the `ReconcileEventsBanner` («Automatische Anpassung», e.g. after the one-time switch) above them.
- Shows per model the name, size, languages, a description and a state suffix (`modelStatus.ts`: e.g. «Nicht installiert», «Aktiv, aber fehlt — wird repariert»).
- Offers Download / Cancel-download, a delete button and a switch. The active model's switch stays on (another model is switched on instead), except in the optional group; the only required model of a group shows «Immer aktiv». Required models are never deletable; `anyBusy` (no second action) also covers a running background download.
- An uninstalled `backgroundDownload` model (Cohere Transcribe 2) has no download button. Its row shows the provisioner state instead: «Wird geladen» while it downloads, otherwise «Noch nicht geladen» (warning colour after a failed attempt), a progress bar, the wait reason or the failure text. The catalog entries carry `backgroundDownload` and `backgroundState`; changes arrive via the push channel `modelCatalog:backgroundState` `{id, state}` (preload `modelCatalog.onBackgroundState`) without reloading the lists. For these models `isInstalled` means `isModelVerified`.
- Uses `ConfirmDialog` + `useToast()` for destructive confirmation and success/error feedback.

### IPC Channels

| Channel | Direction | Purpose |
|---------|-----------|---------|
| `modelCatalog:list` / `modelCatalog:listAsr` | handle | Returns the models of a group (or all ASR models) with `isInstalled`/`isActive` flags, plus `backgroundDownload`/`backgroundState` for background-loaded models |
| `modelCatalog:download` | handle | Downloads a single model (uses the shared `abortSignal` singleton; refuses required models: those come with first launch or, for `backgroundDownload`, from the provisioner) |
| `modelCatalog:delete` | handle | Deletes a model (guards: not required, not active) |
| `modelCatalog:setActive` / `modelCatalog:clearActive` | handle | Switches or clears the active model of a slot group (guard: installed; clearing only for optional groups) |
| `modelCatalog:cancelDownload` | handle | Aborts an in-flight download |
| `modelCatalog:backgroundState` | send | Pushes `{id, state}` of a background download (provisioner state) |

### Release Flow for New ASR Models

**crispasr models (default path):**

1. Mirror the GGUF unchanged; record source repo, revision and sha256 (as for `cohere-transcribe-2` in the catalog comment). A new artifact gets a new id and a new file name with a version, never an R2 overwrite.
2. Upload it with `scripts/upload-r2.sh <file>` and read size and sha256 of the uploaded object from the CDN.
3. Add an entry to `MODEL_DEFINITIONS` in `src/shared/model-catalog.ts`: `group: 'asr'`, `runtime: 'crispasr'`, `description`, `languages`, plus `sha256` and `sizeBytes` of the uploaded object.
4. Check it offline with `scripts/smoke-packaged.sh --asr-model-dir <dir>` (check `crispasr e2e`).
5. Ship an app release — `release.sh` publishes the signed manifest from the catalog (hash sync, see CLAUDE.md "Model hash sync").

**Whisper models (only until the whisper runtime is removed in the version after v0.12.x):**

1. `scripts/convert-hf-whisper.sh <hf-repo> <output-basename>` — converts a HuggingFace Whisper model via `convert-h5-to-ggml.py` and quantizes to `q5_0`. Output: `r2-upload/<basename>.bin`. Prints SHA-256 and size.
2. Upload the file to R2 (`scripts/upload-r2.sh <file>`).
3. Add an entry to `MODEL_DEFINITIONS` in `src/shared/model-catalog.ts`: `group: 'asr'`, `runtime: 'whisper-cpp'`, `isRequired: false`, `description`, `languages`, `accuracyScore`, `speedScore`, plus the correct `sha256` and `sizeBytes`.
4. Ship an app release as above.
