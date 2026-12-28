# IPC API Reference

Therascript uses Electron's IPC (Inter-Process Communication) to bridge the renderer (React UI) and main (Node.js) processes. Every channel that accepts input validates it with a Zod schema before processing. The preload script exposes a typed `window.api` object via `contextBridge`, grouping channels into namespaces.

## Validation Approach

All incoming IPC arguments are typed as `unknown` and parsed through Zod schemas before any business logic executes. Schemas live in `src/shared/validation/` and are imported by both main-process handlers and TypeScript types.

**On validation failure:** `schema.parse(args)` throws a `ZodError`, which Electron serializes back to the renderer as a rejected promise (for `invoke`) or silently drops (for `send`/`on`). No partial processing occurs — validation is the first operation in every handler.

**Schema location by handler group:**

| Handler Group | Schema File |
|---|---|
| session | `src/shared/validation/session-schemas.ts` |
| recording | `src/shared/validation/recording-schemas.ts` |
| task | `src/shared/validation/task-schemas.ts` |
| review | `src/shared/validation/review-schemas.ts` |
| blocklist | `src/shared/validation/blocklist-schemas.ts` |
| import (pdf) | `src/shared/validation/import-schemas.ts` |
| settings | `src/shared/validation/settings-schemas.ts` |
| system | `src/shared/validation/system-schemas.ts` |
| dossier | `src/shared/validation/dossier-schemas.ts` |
| speakers | `src/shared/validation/speaker-schemas.ts` |
| model-update, app-update | `src/shared/validation/model-update-schemas.ts` |
| model-download | _(no input schemas — all channels are parameterless)_ |

---

## Preload Context Bridge

The preload script (`src/preload/index.ts`) exposes two objects on `window`:

- **`window.electron`** — Standard Electron toolkit API (`@electron-toolkit/preload`)
- **`window.api`** — Therascript IPC API (typed as `IpcApi`)

The `api` object contains the following namespaces:

| Namespace | Methods |
|---|---|
| `api.sessions` | `list()`, `delete(sessionId)`, `rename(sessionId, title)`, `setDocumentDate(sessionId, documentDate)`, `onChanged(cb)` |
| `api.recording` | `start(options?)` (`{ dossierId? }`, #206), `stop(sessionId)`, `sendData(sessionId, samples)`, `onDuration(cb)`, `onError(cb)`, `onAutoStopped(cb)` |
| `api.settings` | `get(key)`, `set(key, value)` |
| `api.feedback` | `compose(input)` — prepares a feedback e-mail |
| `api.tasks` | `getSessionTasks(sessionId)`, `isProcessing()`, `onProgress(cb)`, `onCompleted(cb)`, `onError(cb)` |
| `api.blocklist` | `list()`, `add(term, placeholderType)`, `update(id, term, placeholderType)`, `delete(id)` |
| `api.import` | `pdf(filePaths, options?)` (`{ dossierId? }`, #206), `showPDFDialog()`, `getPathForFile(file)` |
| `api.review` | `load(sessionId)`, `save(sessionId, document, entityMap)`, `exportClipboard(text)` |
| `api.system` | `aboutInfo()`, `uninstall()`, `openInFinder(path)` |
| `api.modelDownload` | `status()`, `checkDiskSpace()`, `start()`, `onStatus(cb)` |
| `api.appUpdate` | `getState()`, `check()`, `download()`, `cancelDownload()`, `install()`, `setAutoUpdate(enabled)`, `openInstallGuide()`, `onState(cb)` |
| `api.dossiers` | `list()`, `get(dossierId)`, `create(input)`, `update(dossierId, patch)`, `deletePreview(dossierId)`, `delete(dossierId, fingerprint)`, `timeline(dossierId)`, `listForSession(sessionId)`, `assign(sessionId, dossierId)`, `unassign(sessionId, dossierId)`, `onChanged(cb)` — preload in `src/preload/api/dossiers.ts` |
| `api.speakers` | `people(dossierId)`, `customRoles()`, `addPerson(dossierId, role)`, `changeRole(personId, role)`, `removePerson(personId)`, `view(sessionId, dossierId?)`, `names(sessionIds, dossierId?)`, `assign(input)`, `swap(sessionId, dossierId, speakerKeys)` — #257, preload in `src/preload/api/speakers.ts` |
| `api.search` | `query(input)`, `semantic(input)`, `recentList()`, `recentRemember(query)`, `recentClear()` — preload in `src/preload/api/search.ts` |
| `api.recent` | `list()`, `touch(target)`, `onChanged(cb)` — «Zuletzt geöffnet» (#213), preload in `src/preload/api/recent.ts` |

All `on*` listener methods return an unsubscribe function `() => void`.

**One `ipcRenderer.on` per event channel.** Channels with many subscribers — `sessions:changed`, `dossiers:changed`, `recent:changed`, `search:availabilityChanged`, `summary:changed`, `task:progress`/`started`/`completed`/`error`, `queue:positions` — go through `src/preload/api/channelHub.ts`: each channel and its validation are defined once when the preload module loads (`createChannel(channel, parse)`, a second definition throws — no subscriber can change the validation), the first subscriber registers the channel once, every renderer subscriber lands in a distribution list, the event is validated once per event, a throwing subscriber does not stop the others, and the last unsubscribe removes the listener. Before, every card and popover registered its own listener (`MaxListenersExceededWarning: 11 dossiers:changed listeners added` with a filled list). Tests: `src/preload/api/__tests__/channelHub.test.ts`.

Note: `api.import.getPathForFile(file)` is a local call to `webUtils.getPathForFile()` — it does not use IPC.

---

## Handler Groups

### Session Handlers

Source: `src/main/ipc/session-handlers.ts`

| Channel | Direction | Input Schema | Return Type | Description |
|---|---|---|---|---|
| `session:list` | invoke | _(none)_ | `SessionListItem[]` | All sessions (list projection) ordered by creation date, each with `dossiers: DossierRef[]` (alphabetical) for the badges (#205 AK 5) — a second query over all assignments, merged in `SessionDossierService.listSessions` |
| `session:setDocumentDate` | invoke | `SessionDocumentDateSchema` — `{ sessionId, documentDate: IsoDate }` (valid day, not after today, never `null`) | `{ok:true} \| {ok:false, reason:'not-found' \| 'not-pdf'}` | Document date of a PDF (#205 AK 18–22); sends `sessions:changed` and `dossiers:changed` |
| `session:delete` | invoke | `SessionDeleteSchema` — `{ sessionId: string }` | `void` | Delete a session and its associated files |
| `session:rename` | invoke | `SessionRenameSchema` — `{ sessionId: string, title: string(1..200) }` | `void` | Rename a session title |

**Event channels (main -> renderer, Epic #192):**

| Channel | Payload | Description |
|---|---|---|
| `sessions:changed` | `SessionsChangedSchema` — `{ deletedIds: string[] (max. 1000) }` | A session was created, or its status, title or summary changed, or it was deleted (`deletedIds`); also after a change of assigned dossiers, document date, people or speakers. Sent by `ChangeEvents.notifySessionsChanged` (`src/main/services/ChangeEvents.ts`), bundled per `setImmediate` so one tick yields one event; larger deletions are split. Lists reload via `useLiveQuery`; the navigation history removes deleted sessions (#213 PC 3). Path-only updates (pipeline intermediates) do not fire it. |

### Navigation (Epic #192)

Source: `src/main/services/AppMenuService.ts`, `src/main/index.ts`

| Channel | Direction | Payload | Description |
|---|---|---|---|
| `nav:command` | event | `NavCommandSchema` — `'back' \| 'forward' \| 'toggleSidebar'` | Menu «Gehe zu» → Zurück (⌘[) / Vorwärts (⌘]), «Darstellung» → Seitenleiste ein-/ausblenden (⌃⌘S). #209 adds `'search'`; «Bearbeiten → Auf der Seite suchen …» (⌘F) sends `'find'`. |
| `nav:openSettings` | event | _(none)_ | App menu «Einstellungen…» (⌘,) and tray: opens the settings window in the section last shown (subscribed by `SettingsHost`; ignored while another dialog is open) |

### Feedback Handlers

Source: `src/main/ipc/feedback-handlers.ts`

| Channel | Direction | Input Schema | Return Type | Description |
|---|---|---|---|---|
| `feedback:compose` | invoke | `FeedbackComposeSchema` — `{ kind: 'problem' \| 'idea' \| 'question', text (1–1500), includeTechnicalInfo }` | `{ status: 'handed-over' \| 'failed' }` | Builds a `mailto:` URL in the main process (fixed recipient, technical data added there) and opens it with `shell.openExternal`. Neither the URL nor the error is logged, both can contain the text. |

### Recording Handlers

Source: `src/main/ipc/recording-handlers.ts`

| Channel | Direction | Input Schema | Return Type | Description |
|---|---|---|---|---|
| `recording:start` | invoke | `RecordingStartSchema` — none or `{ dossierId? }` (strict) | `RecordingStartResult` — `{ sessionId, assignment: 'none' \| 'assigned' \| 'failed', title, createdAt }` | Create a new audio session and begin recording. With `dossierId` the session is assigned to that dossier once the WAV file exists and the session is active — before any audio arrives (#206 PC 1); a failing `initWavFile` leaves neither an assignment nor a «Zuletzt» entry; a failed assignment does not stop the recording (`'failed'`, AK 2). Starts duration timer, power save blocker, 2h auto-stop timer, and tray indicator. Throws if a recording is already active. |
| `recording:stop` | invoke | `RecordingStopSchema` — `{ sessionId: string }` | `{ durationSeconds: number }` | Stop the active recording, finalize WAV file, set session status to `transcribing`, and enqueue ML pipeline. Throws if sessionId does not match the active recording. |
| `recording:data` | send (one-way) | `RecordingDataSchema` — `{ sessionId: string, samples: ArrayBuffer }` | _(none)_ | Stream raw audio samples from the renderer's MediaRecorder to the main process for WAV writing. Uses `ipcMain.on` (fire-and-forget). |

**Event channels (main -> renderer):**

| Channel | Payload | Description |
|---|---|---|
| `recording:duration` | `{ seconds: number }` | Emitted every 1 second with elapsed recording time |
| `recording:error` | `{ message: string }` | Emitted when audio chunk writing fails |
| `recording:auto-stopped` | _(none)_ | Emitted when the 2h auto-stop timer fires or recording is stopped from the system tray |

### Task Handlers

Source: `src/main/ipc/task-handlers.ts`

| Channel | Direction | Input Schema | Return Type | Description |
|---|---|---|---|---|
| `task:getSessionTasks` | invoke | `GetSessionTasksSchema` — `{ sessionId: string }` | `Task[]` | Get all pipeline tasks for a session |
| `task:isProcessing` | invoke | _(none)_ | `boolean` | Check if the task queue is currently processing any task |

**Event channels (main -> renderer):**

| Channel | Payload | Description |
|---|---|---|
| `task:progress` | `TaskProgressData` | Emitted during ML pipeline execution with progress percentage and status text |
| `task:completed` | `TaskCompletedData` | Emitted when a pipeline task completes successfully |
| `task:error` | `TaskErrorData` | Emitted when a pipeline task fails |

### Review Handlers

Source: `src/main/ipc/review-handlers.ts`

| Channel | Direction | Input Schema | Return Type | Description |
|---|---|---|---|---|
| `review:load` | invoke | `ReviewLoadSchema` — `{ sessionId: string }` | `{ document: TipTapDoc, entityMap: EntityMap }` | Load the anonymized TipTap document and entity map for review |
| `review:save` | invoke | `ReviewSaveSchema` — `{ sessionId: string, document: { type: "doc", content: any[] }, entityMap: Record<string, EntityMapEntry> }` | `void` | Save edited document and entity map back to storage |
| `review:exportClipboard` | invoke | `ReviewExportClipboardSchema` — `{ text: string }` | `void` | Copy anonymized plain text to the system clipboard |
| `review:exportMarkdownFile` | invoke | `ReviewExportMarkdownFileSchema` — `{ sessionId, fileName, markdown }` | `void` | Put the session as a Markdown file on the clipboard (file URL only, #246) |

The `entityMap` values are validated as objects with fields: `original: string`, `placeholder: string`, `type: PlaceholderType`, `source: "ner" | "blocklist" | "manual"`.

### Blocklist Handlers

Source: `src/main/ipc/blocklist-handlers.ts`

| Channel | Direction | Input Schema | Return Type | Description |
|---|---|---|---|---|
| `blocklist:list` | invoke | _(none)_ | `BlocklistEntry[]` | List all blocklist entries |
| `blocklist:add` | invoke | `BlocklistAddSchema` — `{ term: string(1..200), placeholderType: PlaceholderType }` | `BlocklistEntry` | Add a new term to the blocklist |
| `blocklist:update` | invoke | `BlocklistUpdateSchema` — `{ id: string, term: string(1..200), placeholderType: PlaceholderType }` | `BlocklistEntry` | Update an existing blocklist entry |
| `blocklist:delete` | invoke | `BlocklistDeleteSchema` — `{ id: string }` | `void` | Delete a blocklist entry by ID |

`PlaceholderType` is an enum: `PERSON | ORT | DATUM | KONTAKT | ORGANISATION | MEDIZINISCH | SONSTIGES`.

### PDF Import Handlers

Source: `src/main/ipc/pdf-handlers.ts`

| Channel | Direction | Input Schema | Return Type | Description |
|---|---|---|---|---|
| `import:pdf` | invoke | `ImportPDFSchema` — `{ filePaths: string[](1..20), dossierId? }` (strict) | `ImportPdfResult` — `{ sessions: Session[], unassigned: {sessionId, title}[], failed: {title, reason}[] }` | Import one or more PDF files, each in its own try/catch (missing file, copy failure → `failed`; a PDF deleted while its scanned-pages check runs is skipped silently). Copies each to `~/.therascript/pdf/`, creates a session, assigns it to `dossierId` (if given) BEFORE enqueuing the PDF processing pipeline (#206 PC 2); PDFs whose assignment failed are imported anyway and listed in `unassigned` (AK 2). Rolls back on copy failure. |
| `import:showPDFDialog` | invoke | _(none)_ | `string[]` | Open a native file picker dialog for PDF selection. Returns selected file paths, or empty array if canceled. |

### Dossier Handlers

Source: `src/main/ipc/dossier-handlers.ts`, service `src/main/services/DossierService.ts`, types `src/shared/types/Dossier.ts` and `src/shared/types/ipc/DossierApi.ts`. Every handler validates with `validateIpc`; all objects are `.strict()`. Results are typed unions instead of exceptions, because Electron mangles error messages of `invoke`. Conventions: `Id` = string 1–64, names 1–100 (whitespace only counts as empty), free text ≤ 20 000 (the note ≤ 20 100 in `dossier:update`, see storage.md), dates `YYYY-MM-DD` and a valid calendar day not after today (local time, checked on every call).

| Channel | Direction | Input Schema | Return Type | Description |
|---|---|---|---|---|
| `dossier:list` | invoke | _(none)_ | `DossierListItem[]` | Overview sorted by last name, first name (normalized). Each item: `id, firstName, lastName, publicId, birthDate, entryCount, lastEntryDay` — no diagnoses, medication or note |
| `dossier:get` | invoke | `DossierIdInputSchema` — `{ dossierId }` | `Dossier \| null` | All fields of one dossier |
| `dossier:create` | invoke | `DossierCreateSchema` — `{ firstName, lastName, birthDate?: IsoDate \| null, confirmDuplicate?: boolean }` | `CreateDossierResult` | `{ok:true, dossier}` (the app assigns `publicId`) · `{ok:false, reason:'duplicate-name', duplicates: DossierRef[]}` until called again with `confirmDuplicate: true` |
| `dossier:update` | invoke | `DossierUpdateSchema` — `{ dossierId, patch }`, patch = at least one of `firstName, lastName, birthDate (IsoDate \| null), diagnoses, medication, note` | `UpdateDossierResult` | Autosave per field. `{ok:true, dossier, duplicates}` — a duplicate name is saved and only reported · `{ok:false, reason:'not-found'}` |
| `dossier:deletePreview` | invoke | `DossierIdInputSchema` | `DossierDeletePreview \| null` | `{dossierId, displayName, exclusive:{sessions, pdfs}, shared:{sessions, pdfs, otherDossiers}, search:{exclusiveSearchable, recentQueries}, people:{others, assignedSessions}, blockedByRecording, fingerprint}` — `search` names the search data the dialog lists (#207), `people` the people besides Klient:in 1 and the sessions with speakers assigned to people of this dossier (#257) |
| `dossier:timeline` | invoke | `DossierIdInputSchema` | `TimelineEntry[]` | Timeline (#205): list projection + `dossiers` + `sortDay` (`YYYY-MM-DD`, local day: session = recording, PDF = document date or import day). Order: `sortDay` DESC, sessions before PDFs, `created_at` DESC, `id` DESC. Sessions being deleted are left out |
| `dossier:listForSession` | invoke | `SessionIdInputSchema` — `{ sessionId }` | `DossierRef[]` | Dossiers of one session, alphabetical (editor header) |
| `dossier:assign` / `dossier:unassign` | invoke | `DossierAssignmentSchema` — `{ sessionId, dossierId }` | `{ok:true} \| {ok:false, reason:'not-found'}` | No status check (assign also while recording/processing/after an error); assign is idempotent; unassign is followed by a WAL checkpoint. Both send `sessions:changed` and `dossiers:changed` when something changed |
| `dossier:exportMarkdownFile` | invoke | `DossierExportMarkdownFileSchema` — `{ dossierId, viewMode }` | `void` | Build the dossier with all finished entries as a Markdown file and put it on the clipboard (file URL only, #247); rejects for an unknown dossier or an unreadable transcript |
| `dossier:delete` | invoke | `DossierDeleteSchema` — `{ dossierId, fingerprint: string(≤128) }` | `DeleteDossierResult` | `{ok:true, deletedSessionIds, incomplete}` · `{ok:false, reason:'changed', preview}` (nothing deleted) · `{ok:false, reason:'blocked-recording' \| 'not-found'}` — see storage.md «Deleting a patient dossier» |

**Events (main → renderer):**

| Channel | Payload | Description |
|---|---|---|
| `dossiers:changed` | `{ deletedIds: string[] }` (≤ 1000, parsed with `DossiersChangedSchema` in the preload) | After create, after an update of name or birth date (not for free text — it is shown nowhere else), after a deletion with the deleted ID, after assigning/unassigning and after setting a document date (#205), after a change of people or speakers (#257) |
| `sessions:changed` | `{ deletedIds: string[] }` | Also sent by the dossier deletion with the IDs of the sessions it deleted (via `DossierService`; `SessionService.finishDeletion` itself does not notify, so nothing is sent twice). All other triggers: see «Session Handlers» |

Both events go through `src/main/services/ChangeEvents.ts` (`notifyDossiersChanged`, `notifySessionsChanged`): bundled with `setImmediate`, so one tick yields at most one event per channel with the union of deleted IDs; more than 1000 IDs are split. Without a window nothing is sent. Limit and schemas: `src/shared/validation/change-event-schemas.ts`. The renderer removes deleted dossiers from its page history (current page → `dossiers` overview).

### Speaker Handlers (#257)

Source: `src/main/ipc/speaker-handlers.ts`, services `src/main/services/DossierPeopleService.ts` and `SessionSpeakerService.ts`, types `src/shared/types/Speakers.ts` and `src/shared/types/ipc/SpeakerApi.ts`. Inputs are validated with `validateIpc` (all objects `.strict()`), results are typed unions. A person ID is a string of 1–64 characters, not necessarily a UUID (migration 022). Every actual change sends `sessions:changed` and `dossiers:changed`.

| Channel | Direction | Input | Return Type | Description |
|---|---|---|---|---|
| `speakers:people` | invoke | `DossierIdInputSchema` | `DossierPerson[]` | People of a dossier with their number of sessions, Klient:in 1 first; empty for an unknown dossier |
| `speakers:customRoles` | invoke | _(none)_ | `string[]` | Custom roles in use in any dossier |
| `speakers:addPerson` | invoke | `PersonAddSchema` — `{ dossierId, role }` | `PersonResult` | `{ok:true, person}` · `{ok:false, reason:'not-found' \| 'invalid-role'}` |
| `speakers:changeRole` | invoke | `PersonRoleSchema` — `{ personId, role }` | `PersonResult` | Also `reason: 'owner'` for Klient:in 1. The same role again succeeds and changes nothing |
| `speakers:removePerson` | invoke | `PersonIdInputSchema` — `{ personId }` | `RemovePersonResult` | `{ok:true}` · `{ok:false, reason:'not-found' \| 'owner'}`; the person's assignments go too |
| `speakers:view` | invoke | `SpeakerViewInputSchema` — `{ sessionId, dossierId? }` | `SpeakerView` | `{dossierId, dossierCount, speakers}`: assignment from the view of the dossier; missing or no longer assigned → the first assigned one, `null` without any |
| `speakers:names` | invoke | `SpeakerNamesInputSchema` — `{ sessionIds (≤ 500), dossierId? }` | `Record<sessionId, SpeakerNames>` | Names per session for search hits, same fallback; `{}` for a session without assignments |
| `speakers:assign` | invoke | `SpeakerAssignSchema` — `{ sessionId, dossierId \| null, speakerKey, speakerKeys (≤ 50), target }`, target = `{kind:'self'}` · `{kind:'person', personId}` · `{kind:'newPerson', role}` · `{kind:'none'}` | `SpeakerResult` | `{ok:true, view}` · `{ok:false, reason:'not-found' \| 'invalid-role'}`. `newPerson` adds the person to the dossier and assigns it, both or nothing. `speakerKeys` are all keys of the open document and decide whether there are exactly two speakers |
| `speakers:swap` | invoke | `SpeakerSwapSchema` — `{ sessionId, dossierId, speakerKeys: [a, b] }` | `SpeakerResult` | «Tauschen»; `not-found` unless one is the user and the other a person of this dossier |

### Search Handlers (Epic #192)

Source: `src/main/ipc/search-handlers.ts`, service `src/main/search/SearchService.ts`, types `src/shared/types/Search.ts` and `src/shared/types/ipc/SearchApi.ts`, schemas `src/shared/validation/search-schemas.ts` (all `.strict()`). Feature description: `docs/product/features/search.md`. `search:open`, `search:retryModel` and the event `search:availabilityChanged` carry the search model availability; `search:semantic` runs the search by meaning, the field `semantic` of `SearchAvailability` reports processing and the search process, and `search:open` also starts preloading the model.

| Channel | Direction | Input Schema | Return Type | Description |
|---|---|---|---|---|
| `search:query` | invoke | `SearchQueryInputSchema` — `{ requestId: int ≥ 0, query: string(1..200, not blank, no control characters), scope: {kind:'all'} \| {kind:'dossier', dossierId} \| {kind:'library'} \| {kind:'work', workId} }` | `SearchQueryResult` | `{requestId, dossiers, results, truncated, semantic, literature}`. `literature` (#282, #283): `null` for scope `all`; else `{works, truncated, coverage {total, pending, unreadable, partial}}`, a work is `{id, title, author, year, format, readability, hits}` with `hits {field: 'title'\|'author'\|'body', kind, snippet, focus?}` (title and author only in `library`; ≤ 3 passages per work, ≤ 10 in `work`; ≤ 100 works, of these ≤ 20 found by meaning alone). `dossier` searches the linked works, `library` and `work` leave `results` empty. Scope `all` answers synchronously; a newer query of the same window and scope supersedes an older literature scan. `dossiers` (only for `scope.kind === 'all'`, ≤ 20): `DossierRef[]` matched by name parts or dossier ID. `results` (≤ 100): one `SearchDocumentResult` per session/PDF — `sessionId, type, title, titlePlain, sortDay, dossiers, hits` with ≤ 3 `SearchHit {field, kind, label {speaker?, timestamp?}, snippet {text, marks, truncatedStart, truncatedEnd}, focus}`; `focus` = `{kind:'title'}` · `{kind:'summary'}` · `{kind:'hit', paraFrom, paraTo, ranges?: {p,s,e}[], anchor}`. `semantic`: `'pending'` (call `search:semantic`) or why the search by meaning is unavailable: `'unavailable-processing'` · `'model-missing'` · `'tool-blocked'` · `'error'` |
| `search:semantic` | invoke | `SearchQueryInputSchema` | `SearchQueryResult` | Search by meaning merged with the exact hits (exact first, inside by cosine, all sections ≥ threshold, dossier filter after the ranking). `semantic`: `'complete'`; `'superseded'` when a newer request of the same window and scope replaced it; a hit from the previous vector generation carries `fromEarlierVersion: true` (find it by `anchor`); otherwise the reason as above — `results` then holds the exact hits |
| `search:recent:list` | invoke | _(none)_ | `RecentSearchQuery[]` | The five last searches, newest first: `{query, usedAt}` |
| `search:recent:remember` | invoke | `SearchRecentRememberSchema` — `{ query }` | `void` | Put a query on top (deduplicated by its normalized form, at most five). Only from the search over everything (#211 OOS 3) |
| `search:recent:clear` | invoke | _(none)_ | `void` | Delete all recent searches, then WAL checkpoint (#209 PC 3) |
| `search:open` | invoke | optional `SearchOpenSchema` — `{ scope? }` | `SearchAvailability` | For `library`, `work` and a dossier with linked works the literature vectors are preloaded too. Also starts preloading the search model and vectors when the search by meaning is possible (#209 AK 16) and answers at once. `{ model: SearchModelState, semantic }` — `semantic`: `ready` · `loading` · `unavailable-processing` · `model-missing` · `tool-blocked` · `error`, optional `semanticMessage` (German sentence for `error`/`tool-blocked`); `model`: `ready` · `downloading {progress}` · `retry-scheduled {reason, nextAttemptAt}` · `failed {reason}` · `unpublished`; reasons `network \| disk-space \| checksum \| extract \| unknown` (#210 AK 4/5) |
| `search:retryModel` | invoke | _(none)_ | `SearchAvailability` | «Erneut versuchen»: download the search model now, resolves after the attempt |
| `search:availabilityChanged` | send (main → renderer) | — | `SearchAvailability` | Every change of the model (including download progress, whole percent) or of the search process / processing |

### Recent Handlers (Epic #192, #213)

`src/main/ipc/recent-handlers.ts`, service `src/main/services/RecentService.ts`, repository `src/main/db/repositories/RecentRepository.ts`.

| Channel | Type | Payload | Returns | Description |
|---|---|---|---|---|
| `recent:list` | invoke | _(none)_ | `RecentEntry[]` | At most eight entries, newest first; the running recording (`getActiveSessionId`) always first, even if it fell out of the eight. `{kind:'dossier', dossier: DossierRef}`, `{kind:'session', session: Session (list projection incl. `titlePlain`), recording}`, `{kind:'note', note}` or `{kind:'literature', work: LiteratureRef}`. Sessions with `deleting_at` are never listed |
| `recent:touch` | invoke | `RecentTouchSchema` — `{kind:'dossier'\|'session'\|'note'\|'literature', id}` (strict, discriminated) | `void` | Put an opened dossier or session on top (upsert, strictly increasing `opened_at`), keep eight; unknown or deleting targets are ignored. Sent by the renderer on every dossier/session route (`useRememberOpenedRoute` in `AppShell`); `recording:start` touches the new session itself. Imported PDFs are not touched (not opened) |
| `recent:changed` | event | `RecentChangedSchema` — `{ deletedIds: [] }` | – | After a touch; `RecentList` also reloads on `sessions:changed`/`dossiers:changed` (titles, status, deletions) |

### Note Handlers (#265)

Source: `src/main/ipc/note-handlers.ts`, schemas in `shared/validation/note-schemas.ts`, preload `window.api.notes`.

| Channel | Type | Payload | Description |
|---|---|---|---|
| `note:list` | invoke | `{ dossierId? }` | Notes, newest first (`NoteListItem[]`) |
| `note:get` | invoke | `{ noteId }` | `Note \| null` |
| `note:create` | invoke | `{ dossierId? }` | Empty note; `null` if the dossier does not exist |
| `note:save` | invoke | `{ id, text, baseRev, force? }` or `{ id, document, entityMap, baseRev, force? }` | Saves; `conflict` with the stored note if `baseRev` is old, `too-long`, `not-found` |
| `note:setTitle` | invoke | `{ noteId, title }` (max. 1,000) | Sets the note's own title, empty removes it; `{title, titleSnapshot}` or `null` |
| `note:pseudonymize` / `note:cancelPseudonymize` | invoke | `{ noteId }` | Start (`{ok}` or `not-found`) or cancel the pseudonymization of a note |
| `note:getPseudonymizeState` | invoke | `{ noteId }` | Current state |
| `note:pseudonymizeState` | event | `{ noteId, state, progress, waitingFor?, count?, added?, textChanged?, reason? }` | State of a run; never text |
| `note:assign` / `note:unassign` | invoke | `{ noteId, dossierId }` | Assignment to a patient dossier |
| `note:delete` | invoke | `{ noteId }` | Final; an unknown ID is no error |
| `note:discardIfEmpty` | invoke | `{ noteId }` | Deletes a note that was never written |
| `note:countFromSession` | invoke | `{ sessionId }` | Notes made from this entry (delete dialog) |
| `notes:changed` | event | `{ deletedIds }` | After every change of a note |

### Literature Handlers (#278)

Source: `src/main/ipc/literature-handlers.ts`, types in `shared/types/ipc/LiteratureApi.ts`, schemas in `shared/validation/literature-schemas.ts`, preload `window.api.literature`. No answer contains a path, except the file dialog, which returns what the user just chose.

| Channel | Type | Payload | Description |
|---|---|---|---|
| `literature:list` | invoke | _(none)_ | All works, newest first (`LiteratureListItem[]`) |
| `literature:get` | invoke | `{ workId }` | `LiteratureListItem \| null` |
| `literature:text` | invoke | `{ workId }` | Published text and table of contents (`LiteratureText`, `gen` 0 = none yet) or `null` |
| `literature:showImportDialog` | invoke | _(none)_ | Chosen file paths |
| `literature:import` | invoke | `{ filePaths }` (1–100) | `{ imported, failed }`, one German reason per rejected file |
| `literature:update` | invoke | `{ workId, patch: { title?, author?, year? } }` | Title, author, year; an empty title falls back to the file name |
| `literature:openOriginal` | invoke | `{ workId }` | Opens the stored copy; `not-found`, `file-missing` or `no-app` |
| `literature:delete` | invoke | `{ workId }` | Removes the work and its copy |
| `literature:retry` | invoke | `{ workId }` | Builds again what failed |
| `literature:restartOcr` | invoke | `{ workId }` | Recognises all pages of a PDF again; `not-found` or `not-pdf` |
| `literature:link`, `literature:unlink` | invoke | `{ workId, target: { kind: 'dossier' \| 'session', id } }` | Idempotent, in every processing state; `not-found` for an unknown or deleting work or target. `session` covers sessions and PDF documents |
| `literature:listForDossier` | invoke | `{ dossierId }` | Works of the dossier, linked directly or through its entries, each once (`DossierLiteratureItem[]` with `direct` and `via`) |
| `literature:listForSession` | invoke | `{ sessionId }` | Works linked to a session or PDF document |
| `literature:changed` | event | `{ deletedIds }` | After every change of a work |
| `literature:progress` | event | `{ workId, phase, done, total }` | At most four per second |

### AI Access Log

| Channel | Type | Payload | Description |
|---|---|---|---|
| `ai:accessLog` | invoke | `{ connectionId, before }` (`before`: access ID or `null`) | Access log of one connection (#266), 50 per page, newest first (`AiAccessPage`); an unknown ID gives an empty page |

### Model Download Handlers

Source: `src/main/ipc/model-download-handlers.ts`

| Channel | Direction | Input Schema | Return Type | Description |
|---|---|---|---|---|
| `modelDownload:status` | invoke | _(none)_ | `{ modelsReady: boolean, models: { id, label, sizeBytes }[] }` | Check whether all required models are present and list model definitions |
| `modelDownload:checkDiskSpace` | invoke | _(none)_ | `{ sufficient: boolean, availableBytes: number, requiredBytes: number }` | Check if the 6 GB minimum disk space is available (`MINIMUM_DISK_SPACE_BYTES`; 5 GB until v0.11.x) |
| `modelDownload:start` | invoke | _(none)_ | `void` | Begin downloading all missing models. Progress is reported via the `modelDownload:status` event channel. |

**Event channels (main -> renderer):**

| Channel | Payload | Description |
|---|---|---|
| `modelDownload:status` | `ModelDownloadStatus` | Emitted during model downloads with per-model progress and overall status |

### App Update Handlers

Source: `src/main/ipc/app-update-handlers.ts`

| Channel | Direction | Input Schema | Return Type | Description |
|---|---|---|---|---|
| `appUpdate:getState` | invoke | _(none)_ | `AppUpdateState` | Current update state from `AppUpdateService` — app and models as one update (Issues #164/#165/#167) |
| `appUpdate:check` | invoke | _(none)_ | `AppUpdateState` | Trigger a full consolidated check (model + app) against the signed R2 manifest |
| `appUpdate:download` | invoke | _(none)_ | `void` | Start a manual download (progress via `appUpdate:state`) |
| `appUpdate:cancelDownload` | invoke | _(none)_ | `void` | Cancel the running download |
| `appUpdate:install` | invoke | _(none)_ | `AppUpdateInstallResult` | Install a ready update now, or mark it pending while work is running |
| `appUpdate:setAutoUpdate` | invoke | `{ enabled: boolean }` | `void` | Setting «Automatische Updates» (#165) |
| `appUpdate:openInstallGuide` | invoke | _(none)_ | `void` | Open the installation guide on the website (manual update path) |

**Event channels (main -> renderer):**

| Channel | Payload | Description |
|---|---|---|
| `appUpdate:state` | `AppUpdateState` | Every change of the app update state |

### Settings Handlers

Source: `src/main/ipc/settings-handlers.ts`

| Channel | Direction | Input Schema | Return Type | Description |
|---|---|---|---|---|
| `settings:get` | invoke | `SettingsGetSchema` — `{ key: SettingsKey }` | `unknown` | Read a setting value from electron-store |
| `settings:set` | invoke | `SettingsSetSchema` — `{ key: SettingsKey, value: unknown }` | `void` | Write a setting value. When `key` is `"theme"`, also syncs Electron's `nativeTheme.themeSource`. |

`SettingsKey` is an enum: `activeModels | firstLaunchDone | consentReminderShown | modelsDownloaded | theme | sidePanelOpen | sidebarOpen | sidebarWidth | sidePanelWidth` (`sidePanelOpen`: right side panel of the detail views shown, default `true`, #290; `sidebarOpen`: sidebar shown, default `true`, Epic #192; `sidebarWidth` / `sidePanelWidth`: dragged widths of the two side bars in pixels, limits and defaults in `shared/constants/panel-widths.ts`).

#### View mode (Issue #203)

| Channel | Direction | Input Schema | Return Type | Description |
|---|---|---|---|---|
| `viewMode:getSync` | sendSync | _(none)_ | `ViewMode` | Read by the preload **synchronously** before the renderer runs (`window.api.viewMode.initial`), so the first render already shows the saved view. Unknown/unreadable → `'pseudonymized'` |
| `sidebarOpen:getSync` | sendSync | _(none)_ | `boolean` | Read by the preload synchronously (`window.api.nav.initialSidebarOpen`, Epic #192) so the sidebar never flashes at start. Anything but `false` → `true` |
| `panelWidths:getSync` | sendSync | _(none)_ | `{ sidebar: number, sidePanel: number }` | Read by the preload synchronously (`window.api.nav.initialPanelWidths`) so the side bars start at their stored width. Each value is rounded and clamped, an unreadable one gives its default |
| `viewMode:set` | invoke | `ViewModeSetSchema` — `{ mode: 'pseudonymized' \| 'plain' }` | `void` | Persist the chosen view (electron-store `viewMode`) |

### System Handlers

Source: `src/main/ipc/system-handlers.ts`

| Channel | Direction | Input Schema | Return Type | Description |
|---|---|---|---|---|
| `system:aboutInfo` | invoke | _(none)_ | `AboutInfo` | Gather system information: app version, Electron version, macOS version, chip name, total RAM, FileVault status, storage usage (models, sessions, originals of the Fachliteratur), data directory path |
| `system:openInFinder` | invoke | `OpenInFinderSchema` — `{ path: string }` | `void` | Open a file or directory in Finder |
| `system:uninstall` | invoke | _(none)_ | `boolean` | Show confirmation dialog, then delete all app data (`~/.therascript/`), settings, and quit. Returns `false` if user cancels. |

---

## Channel Summary

### All invoke channels (renderer -> main, request/response)

| Channel | Handler Group |
|---|---|
| `session:list` | session |
| `session:delete` | session |
| `session:rename` | session |
| `recording:start` | recording |
| `recording:stop` | recording |
| `task:getSessionTasks` | task |
| `task:isProcessing` | task |
| `review:load` | review |
| `review:save` | review |
| `review:exportClipboard` | review |
| `review:exportMarkdownFile` | review |
| `blocklist:list` | blocklist |
| `blocklist:add` | blocklist |
| `blocklist:update` | blocklist |
| `blocklist:delete` | blocklist |
| `feedback:compose` | feedback |
| `import:pdf` | pdf |
| `import:showPDFDialog` | pdf |
| `modelDownload:status` | model-download |
| `modelDownload:checkDiskSpace` | model-download |
| `modelDownload:start` | model-download |
| `appUpdate:getState` | app-update |
| `appUpdate:check` | app-update |
| `appUpdate:download` | app-update |
| `appUpdate:cancelDownload` | app-update |
| `appUpdate:install` | app-update |
| `appUpdate:setAutoUpdate` | app-update |
| `appUpdate:openInstallGuide` | app-update |
| `settings:get` | settings |
| `settings:set` | settings |
| `system:aboutInfo` | system |
| `system:openInFinder` | system |
| `system:uninstall` | system |
| `speakers:people` | speakers |
| `speakers:customRoles` | speakers |
| `speakers:addPerson` | speakers |
| `speakers:changeRole` | speakers |
| `speakers:removePerson` | speakers |
| `speakers:view` | speakers |
| `speakers:names` | speakers |
| `speakers:assign` | speakers |
| `speakers:swap` | speakers |
| `search:query` | search |
| `search:semantic` | search |
| `search:recent:list` | search |
| `search:recent:remember` | search |
| `search:recent:clear` | search |
| `search:open` | search |
| `search:retryModel` | search |
| `recent:list` | recent |
| `recent:touch` | recent |
| `literature:list` | literature |
| `literature:get` | literature |
| `literature:text` | literature |
| `literature:showImportDialog` | literature |
| `literature:import` | literature |
| `literature:update` | literature |
| `literature:openOriginal` | literature |
| `literature:delete` | literature |
| `literature:retry` | literature |
| `literature:restartOcr` | literature |
| `literature:link` | literature |
| `literature:unlink` | literature |
| `literature:listForDossier` | literature |
| `literature:listForSession` | literature |

### All send channels (renderer -> main, fire-and-forget)

| Channel | Handler Group |
|---|---|
| `recording:data` | recording |

### All event channels (main -> renderer, push)

| Channel | Handler Group |
|---|---|
| `recording:duration` | recording |
| `recording:error` | recording |
| `recording:auto-stopped` | recording |
| `task:progress` | task |
| `task:completed` | task |
| `task:error` | task |
| `modelDownload:status` | model-download |
| `appUpdate:state` | app-update |
| `sessions:changed` | session (ChangeEvents) |
| `recent:changed` | recent (ChangeEvents) |
| `literature:changed` | literature (ChangeEvents) |
| `literature:progress` | literature |
| `nav:command` | app menu |
| `nav:openSettings` | app menu / tray |
| `search:availabilityChanged` | search (ModelProvisioner, SearchWorker) |
| `modelReconcile:changed` | model-provisioners (new reconcile event while the window is open, e.g. the ASR default switch) |
| `modelCatalog:changed` | model-provisioners (a background download finished or the ASR default switched; Settings → Modelle reloads its lists) |
| `modelCatalog:backgroundState` | model-provisioners — payload `{ id, state }` (`BackgroundModelStatePayload`, `state` is a `SearchModelState`). Sent on every state change of a `backgroundDownload` model's provisioner (e.g. Cohere Transcribe 2): Settings → Modelle shows «Wird geladen», progress, wait reason or failure on that card without reloading the lists. Preload: `modelCatalog.onBackgroundState(cb)`. Catalog entries (`modelCatalog:list`) carry `backgroundDownload` and the current `backgroundState` for the first render. |

### Tool Health (Issue #168)

Source: `src/main/ipc/tool-health-handlers.ts`

| Channel | Direction | Input Schema | Return Type | Description |
|---|---|---|---|---|
| `toolHealth:getState` | invoke | _(none)_ | `ToolHealthState \| null` | Status of the bundled tools (`checking` / `ok` / `blocked`, blocked tools, bundle path) |
| `toolHealth:recheck` | invoke | _(none)_ | `ToolHealthState \| null` | Check again (and repair silently if the app is approved) |
| `toolHealth:openGuide` | invoke | _(none)_ | `void` | Opens the installation guide (way without terminal) |
| `toolHealth:state` | event | — | `ToolHealthState` (`ToolHealthStateSchema`) | Every change of the tool status |

### Summary — blocked tools (Issue #168)

| Channel | Direction | Input Schema | Return Type | Description |
|---|---|---|---|---|
| `summary:missingReason` | invoke | `SummaryGetInputSchema` | `'tool-blocked' \| null` | Why the summary is missing: the last attempt failed on a tool blocked by macOS |
| `summary:regenerate` | invoke | `SummaryGetInputSchema` | `boolean` | Enqueue one summarization task for a review session; false if nothing to do |

Since Issue #203, `summary:updateTitle` and `summary:updateText` resolve with the updated `SummaryRecord` (incl. `titleSnapshot`/`textSnapshot`), and `session:list` rows carry `titlePlain`/`summaryPlain`, resolved in the main process.
| `summary:changed` | event | — | `{ sessionId }` (`SummaryChangedSchema`) | Title, summary or transcript changed outside the editor (AI application, #263), or a summarization attempt failed — reload |
