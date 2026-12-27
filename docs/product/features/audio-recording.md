# Audio Recording

## Overview

Therascript captures therapy sessions as mono WAV audio using the Web Audio API in the renderer process. Audio data is streamed to the main process via IPC, where it is written incrementally to disk. When the user stops the recording (or the auto-stop limit is reached), the WAV file is finalized and the ML processing pipeline begins automatically.

## Recording Flow

1. **Start** -- User clicks the record button on the session dashboard. The main process creates a new session (status `recording`), initializes a WAV file at `~/.therascript/audio/<sessionId>.wav`, writes a placeholder header, activates the power save blocker, starts a 1 Hz duration timer, arms the 2-hour auto-stop timeout, and switches the system tray to recording state.
2. **Recording active** -- The renderer captures audio via Web Audio API and sends PCM Float32 chunks to the main process over the `recording:data` IPC channel. The main process converts each chunk from Float32 to Int16 and appends it to the open WAV file descriptor. The duration timer sends `recording:duration` events back to the renderer every second.
3. **Stop** -- The user clicks "Aufnahme stoppen" (in the UI or system tray menu). The main process finalizes the WAV header with the correct data size, updates the session status to `transcribing`, enqueues the audio ML pipeline (ASR, diarization, NER), and resets tray state.
4. **Processing begins** -- The task queue picks up the session for sequential ML processing.

## Audio Format

| Property | Value |
|---|---|
| Container | WAV (RIFF) |
| Encoding | PCM (AudioFormat = 1) |
| Sample rate | 48,000 Hz |
| Bit depth | 16-bit signed integer |
| Channels | 1 (mono) |
| Header size | 44 bytes (standard WAV) |

The renderer captures Float32 samples from the AudioWorklet; conversion to 16-bit PCM happens in `AudioFileService.appendChunk()` on the main process side.

## VU Meter

The `VUMeter` component provides real-time audio level feedback during recording.

- **Input**: RMS level (0.0 -- 1.0) from the AudioWorklet, one value per ~16 ms window (768 samples, 62.5 messages/s).
- **Delivery (Issue #140)**: Neither the level nor the duration enters React state. `useRecording` exposes both as value stores (`level`, `duration`; `src/renderer/src/utils/valueStore.ts`). `VUMeter` subscribes itself and paints bar heights, colors and `aria-valuenow` directly via refs, at most once per animation frame; `RecordingSessionCard` and `RecordingBar` read the duration via `useSyncExternalStore`. Keeping the level in state re-rendered the whole app 60--120 times per second during recording. New consumers (e.g. a level warning) should subscribe the same way.
- **No signal**: If no level arrives for 100 ms (mic unplugged, AudioContext interrupted), the meter decays to zero instead of freezing on the last speech level.
- **Visualization**: 6 vertical bars arranged symmetrically -- center bars are taller, edge bars shorter, all scaled by the current audio level.
- **dB normalization**: Raw RMS is converted to dB (`20 * log10(level)`), then normalized to a 0--1 range between -60 dB (silence) and -6 dBFS (loud speech). This provides perceptually correct scaling across different microphones.
- **Smoothing**: Exponential smoothing (0.5 attack / 0.5 decay) per worklet value for visual continuity without sluggishness.
- **Color coding**:
  - Green (`#16a34a`) -- normal speech levels (height <= 0.5)
  - Orange (`#ea580c`) -- loud (height > 0.5)
  - Red (`#dc2626`) -- clipping risk (height > 0.8)
- **Accessibility**: Uses `role="meter"` with `aria-label="Audiopegel"` and `aria-valuenow` reporting the smoothed percentage.

The `RecordingSessionCard` also displays a monospace duration timer in `HH:MM:SS` format, updated every second; the `RecordingBar` shows the same timer on every other page (e.g. the editor), the settings window in its header pill. Starting a recording — from the page header or the record icon in the sidebar — navigates to the sessions list, where the live card lives (Epic #192).

**Recording from a patient dossier (#206):** «Aufnahme starten» in the head of a dossier page calls `startRecording({ dossierId, dossierName })`. `recording:start` receives `{ dossierId }` and assigns the new session to the dossier once the WAV file exists and the session is the active recording — before the first audio chunk, so the session belongs to the dossier from the start (PC 1); if `initWavFile` throws, no assignment and no «Zuletzt» entry is left behind. If the assignment fails (dossier deleted meanwhile, database error), the recording starts anyway and the result says `assignment: 'failed'`; the renderer then shows an error toast with the session's own time (`createdAt` from `recording:start`, matching its title — not the moment before the microphone prompt) «Die Aufnahme vom 14.11.2026, 10:05 läuft, konnte dem Patientendossier «Hofer, Lukas» aber nicht zugeordnet werden. …» (AK 2). The app stays on the dossier page; its timeline shows the live card, the `ConsentBanner` appears above it and the `RecordingBar` is hidden there. The assignment is never removed by how the recording ends — stop, auto-stop, tray stop, a failing stop, quitting the app, crash recovery (restore or discard) only change the status (PC 3; `recording-handlers.dossier.test.ts`). «Aufnahme starten» is hidden in the dossier head while recording, like on the sessions list. After «Aufnahme starten» (dossier head, sessions list, sidebar) the focus moves to «Aufnahme stoppen» of the live card as soon as it appears (`stores/liveCardFocus.ts`, one-shot request valid for 5 s).

## Consent Banner

The `ConsentBanner` is a warning shown above the sessions list — and on the page of a patient dossier whose timeline shows the running recording (#206) — while a recording is active. It reminds the therapist to obtain patient consent before recording.

- **When shown**: On every recording start until the user dismisses it with the "Nicht mehr anzeigen" checkbox checked.
- **Content**: "Bitte stellen Sie sicher, dass die aufgenommene Person der Aufnahme zugestimmt hat (StGB Art. 179bis)." -- a reference to the Swiss criminal code provision on unauthorized audio recording.
- **Persistence**: Controlled by the `consentReminderShown` key in electron-store. When the user checks "Nicht mehr anzeigen" and dismisses the banner, the key is set to `true` and the banner never appears again.
- **Dismissal without checkbox**: If the user closes the banner without checking the checkbox, it will reappear on the next recording. Within the same recording it stays dismissed even when the user navigates away and back (tracked per recording as `consentDismissed` in the `RecordingContext`, reset on every new recording).

## System Tray

`TrayService` provides a macOS menu bar icon with recording-aware behavior.

**Icon states:**
- **Idle** -- Default icon, tooltip reads "Therascript", no title text.
- **Recording** -- Recording icon (red), tooltip reads "Therascript -- Aufnahme lauft HH:MM:SS", title displays the running duration next to the icon.

**Context menu items:**
- During recording: "Aufnahme stoppen" (triggers `stopRecordingFromTray()`), separator, "Fenster anzeigen", separator, "Beenden".
- When idle: "Fenster anzeigen", separator, "Beenden".

The duration displayed in the tray title is updated every second via `updateDuration()`, driven by the same 1 Hz interval in the recording handlers.

## Auto-Stop

Recording is automatically stopped after **2 hours** (7,200 seconds).

- A `setTimeout` is armed in the main process when recording starts (`AUTO_STOP_MS = 7200 * 1000`).
- When triggered, `autoStopRecording()` finalizes the WAV file, enqueues ML processing, notifies the renderer via `recording:auto-stopped`, and shows a macOS system notification: "Aufnahme gestoppt -- Die Aufnahme wurde automatisch nach 2 Stunden gestoppt."
- The renderer displays a live countdown ("Auto-Stop nach HH:MM:SS") below the stop button so the user always knows how much time remains.

## Background Behavior

- When the window is minimized or loses focus, audio capture continues uninterrupted because the Web Audio API stream and the main-process file writer operate independently of window visibility.
- The app stays running in the background when the window is closed (managed by the system tray).

## Power Save Blocker

The main process activates Electron's `powerSaveBlocker` with type `prevent-app-suspension` when recording starts. This prevents macOS from suspending the app or putting the system to sleep during an active recording. The blocker is stopped when recording ends (normal stop, auto-stop, or app quit).

## Navigation During Recording

Recording is a status, not a mode: the full app stays navigable while a recording is active. The session card with status `recording` becomes the live recording control (`RecordingSessionCard`): pulsing REC indicator, live timer, compact VU meter, stop button, and auto-stop countdown live directly in the sessions list. There is no separate fullscreen recording view.

In views where that card is not visible (Review, the dossier overview, the page of a dossier the recording is not assigned to), a slim red `RecordingBar` appears directly below the title bar showing the pulsing dot, "Aufnahme läuft", and the live timer; clicking it navigates back to the sessions list. The settings window shows its own pill with «Zur Aufnahme». The bar and the card are mutually exclusive so the same information is never shown twice: `AppShell` hides the bar on the sessions list and on the page of every dossier the recording is currently assigned to (`hooks/useRecordingDossierIds.ts` — `dossier:listForSession` of the recording, refreshed on `sessions:changed`/`dossiers:changed`, so an assignment made during the recording via the badges counts too; until the first answer the dossier the recording was started from).

Only two actions remain blocked while recording: starting a second recording (button hidden, main process throws) and the model-update restart (gated in `model-update-handlers.ts`). PDF import is allowed, but the task queue is paused for the duration of the recording — see the queue pause section in [transcription-pipeline.md](transcription-pipeline.md). Recording errors surface as an error toast — except a missing microphone permission, see below.

## Microphone Permission

macOS ties the microphone permission (TCC) to the main app's Designated Requirement. Builds are signed with `designated => identifier "com.therascript.app"` (ADR-009, `build-scripts/afterPack.js`), so the permission survives updates; the default ad-hoc requirement (`cdhash H"…"`) lost it with every build. The German prompt text comes from `mac.extendInfo.NSMicrophoneUsageDescription` in `electron-builder.yml`.

The renderer cannot read the permission (sandbox), so the main process exposes `microphone:getState | ensureAccess | dismissHint | openSettings` (`MicrophoneService.ts`, `microphone-handlers.ts`). The setting `microphoneWasGranted` remembers whether the installation ever had the permission; existing installations (`modelsDownloaded`) are migrated to `true` once (Issue #161, Postcondition 2).

| Situation | Behaviour |
|---|---|
| First setup | `FirstLaunchScreen` shows an optional «Mikrofon» row with [Erlauben]. |
| Start of the app / window becomes visible, status `not-determined` and previously granted (e.g. after an update) | `MicrophoneBanner` «Für Aufnahmen braucht Therascript die Mikrofon-Berechtigung …» with [Mikrofon erlauben] / [Später]. «Später» resets `microphoneWasGranted`, so the next reminder only comes at the next recording start. |
| Recording start | `useRecording` calls `ensureAccess()` before `getUserMedia` (macOS asks while nothing is decided, `unknown` counts as undecided) and reports the status to the hook: `granted` clears any hint, even if the recording then fails for another reason. On `denied`/`restricted` (or `NotAllowedError`), no session is created and the banner shows the path System Settings → Datenschutz & Sicherheit → Mikrofon with [Systemeinstellungen öffnen]. |

The banner never appears during a recording. The check is a non-blocking renderer effect (`useMicrophonePermission`) and runs again on `visibilitychange`, so a window hidden during an update restart shows the hint as soon as it opens.

## Crash Recovery

`AudioFileService` maintains a recovery buffer that is dumped to a separate `.pcm` file every 60 seconds (at `~/.therascript/recovery/<sessionId>.pcm`), retaining the last 60 seconds of PCM data. On startup, `checkForRecovery()` detects sessions stuck in `recording` status and `recoverSession()` can reconstruct the WAV from the recovery file. If the app is quit during recording, `cleanupRecordingOnQuit()` finalizes the WAV and marks the session status as `error`.

## Source Files

| File | Purpose |
|---|---|
| `src/renderer/src/components/RecordingSessionCard.tsx` | Live recording control in the sessions list: timer, compact VU meter, stop button, auto-stop countdown |
| `src/renderer/src/components/shell/RecordingBar.tsx` | Slim recording status bar on every page that does not show the live card |
| `src/renderer/src/hooks/useRecordingDossierIds.ts` | Dossiers the running recording is assigned to (their timeline shows the live card, #206) |
| `src/renderer/src/components/VUMeter.tsx` | Audio level visualization (6-bar symmetric meter, subscribes to the level itself) |
| `src/renderer/src/components/ConsentBanner.tsx` | First-recording consent reminder |
| `src/renderer/src/components/MicrophoneBanner.tsx` | Microphone hints: permission lost (e.g. after an update) or denied at recording start |
| `src/renderer/src/components/MicrophoneSetupRow.tsx` | Optional microphone row in `FirstLaunchScreen` |
| `src/renderer/src/hooks/useMicrophonePermission.ts` | Hint state, check on mount and `visibilitychange` |
| `src/main/services/MicrophoneService.ts` | Permission state, `ensureAccess`, «Später», `microphoneWasGranted` |
| `src/main/ipc/microphone-handlers.ts` | IPC handlers `microphone:*` |
| `src/main/ipc/recording-handlers.ts` | IPC handlers: start, stop, data streaming, auto-stop, recovery |
| `src/main/services/AudioFileService.ts` | WAV file creation, chunk writing, header finalization, crash recovery |
| `src/main/services/TrayService.ts` | System tray icon, menu, duration display |
