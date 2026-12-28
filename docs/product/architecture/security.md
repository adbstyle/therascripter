# Security Architecture

Therascript processes sensitive therapy session data. Every design decision prioritizes patient privacy: all processing stays on-device, the app never sends content by itself, the renderer has no network access in production, and Electron's attack surface is reduced through hardened defaults. The one way for content to another application is an AI connection the user sets up (see «AI connections»).

## Content Security Policy (CSP)

CSP headers are injected via `session.defaultSession.webRequest.onHeadersReceived` in `src/main/index.ts`.

**Production CSP (strict lockdown):**

```
default-src 'none';
script-src 'self';
style-src 'self' 'unsafe-inline';
img-src 'self' data:;
font-src 'self';
connect-src 'none';
frame-src 'none';
object-src 'none';
base-uri 'none';
form-action 'none';
```

Key directives:

- **`default-src 'none'`** — Blocks everything not explicitly allowed.
- **`connect-src 'none'`** — The renderer has zero network access (the main process still fetches the R2 manifest and model downloads, see [settings.md](../features/settings.md) and Issue #162). No XHR, fetch, WebSocket, or EventSource requests can be made from the renderer. This is the backbone of NFR-12: the app itself sends no content.
- **`frame-src 'none'`** and **`object-src 'none'`** — No iframes, embeds, or plugins.
- **`base-uri 'none'`** and **`form-action 'none'`** — Prevent base tag injection and form submission attacks.
- **`style-src 'self' 'unsafe-inline'`** — Inline styles are allowed because Tailwind CSS and TipTap generate them at runtime.

**Development CSP** relaxes restrictions for Vite HMR: `script-src` includes `'unsafe-inline'` and `connect-src` allows `ws://localhost:*` for WebSocket hot-reload.

## Electron Fuses

Fuses are compile-time toggles baked into the Electron binary. Once flipped, they cannot be changed at runtime. Therascript configures them in `build-scripts/afterPack.js`:

| Fuse | Value | Purpose |
|------|-------|---------|
| `RunAsNode` | `false` | Prevents using the Electron binary as a generic Node.js runtime via `ELECTRON_RUN_AS_NODE`. Blocks a common privilege escalation vector. |
| `EnableCookieEncryption` | `false` | Off on purpose: it makes Electron read the keychain item «Therascript Safe Storage» on every start, which asks for the Mac password after each update (see «Keychain» below). Therascript uses no cookies. |
| `EnableNodeOptionsEnvironmentVariable` | `false` | Ignores `NODE_OPTIONS` environment variable, preventing injection of `--inspect` or `--require` flags. |
| `EnableNodeCliInspectArguments` | `false` | Disables `--inspect` and `--inspect-brk` CLI arguments, preventing remote debugging attachment. |
| `OnlyLoadAppFromAsar` | `true` | Forces the app to load only from the asar archive, preventing code injection via unpacked app directories. |
| `EnableEmbeddedAsarIntegrityValidation` | `false` | Disabled because asar integrity validation requires a proper Apple Developer code signing certificate. |

After flipping fuses, `resetAdHocDarwinSignature: true` re-signs the binary with an ad-hoc signature (`codesign --sign -`). Without this step, macOS would kill the app on launch with `CODESIGNING, Code 2 Invalid Page` because the fuse changes invalidate the original signature. `afterPack.js` then signs the helper apps and the main app once more with an explicit Designated Requirement (see Code Signing).

## Context Isolation and Sandbox

Both are always enabled in the `BrowserWindow` configuration (`src/main/index.ts`):

```typescript
webPreferences: {
  preload: join(__dirname, '../preload/index.js'),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true
}
```

- **`contextIsolation: true`** — The renderer's JavaScript context is completely separated from the preload script's context. The renderer cannot access Node.js APIs or Electron internals directly. All communication goes through the `contextBridge`.
- **`nodeIntegration: false`** — Node.js APIs (`require`, `fs`, `child_process`, etc.) are not available in the renderer process.
- **`sandbox: true`** — The renderer process runs in a Chromium sandbox with restricted OS-level access. Even if an attacker achieves code execution in the renderer, they cannot access the filesystem or spawn processes.

This means all main process functionality is only reachable through explicitly defined IPC channels validated with Zod schemas.

## BrowserWindow Security

### Navigation Blocking

All navigation away from the app is blocked (`src/main/index.ts`):

```typescript
mainWindow.webContents.on('will-navigate', (event, url) => {
  const devURL = process.env['ELECTRON_RENDERER_URL'] || ''
  if (!app.isPackaged && url.startsWith(devURL)) return
  event.preventDefault()
})
```

In production, every navigation attempt is cancelled. In development, only navigation to the Vite dev server URL is permitted. This prevents `file://` protocol attacks and redirection to malicious external pages.

### Popup Denial

New window creation is always denied:

```typescript
mainWindow.webContents.setWindowOpenHandler(({ url }) => {
  if (url.startsWith('https:') || url.startsWith('http:')) {
    shell.openExternal(url)
  }
  return { action: 'deny' }
})
```

If a link targets `_blank` or `window.open()` is called, the window is never created. HTTP/HTTPS URLs are opened in the user's default browser via `shell.openExternal` instead.

## FileVault Check

At startup, `checkFileVaultOnStartup()` in `src/main/services/FileVaultService.ts` runs the macOS `fdesetup status` command to determine whether FileVault disk encryption is active.

If FileVault is **not enabled**, a warning dialog is shown (in German):

> **FileVault nicht aktiv**
>
> Therascript speichert vertrauliche Therapiedaten lokal. Ohne FileVault-Verschluesselung sind diese Daten bei physischem Zugriff auf Ihren Mac ungeschuetzt.

The dialog directs the user to enable FileVault via System Settings. The check is non-blocking — the app continues to function regardless of the result. If `fdesetup` is unavailable or times out (5-second limit), the check is silently skipped.

## Protection of stored data

The app does not encrypt stored data (decision in [ADR-012](../decisions/012-ai-connections.md)). The folders under `~/.therascript/` have mode 0700, so other accounts without admin rights cannot open them. FileVault protects the switched-off Mac; the app checks it and does not enforce it. Any program of the same user that may read files reads everything in clear text.

## Code Signing

Therascript does not use an Apple Developer certificate. The `electron-builder.yml` configuration sets:

```yaml
mac:
  identity: null
```

This tells electron-builder to skip code signing entirely during the build. Instead, `afterPack.js` applies an ad-hoc signature after flipping Electron Fuses:

```javascript
await flipFuses(electronBinary, {
  resetAdHocDarwinSignature: true,
  // ... fuse options
})
```

The ad-hoc signature (`codesign --sign -`) ensures the binary's code pages are valid on ARM64 macOS, which requires all executable code to be signed. Without any signature, Apple Silicon Macs refuse to run the binary.

**Designated Requirement (ADR-009, Issue #161).** A plain ad-hoc signature has the requirement `cdhash H"…"`, which changes with every build. macOS binds the microphone permission (TCC) to that requirement, so it was lost on every update. `afterPack.js` therefore re-signs, after `flipFuses`, first each helper app and then the main app (without `--deep`) with `designated => identifier "<bundle-id>"`. Trade-off: another ad-hoc-signed app with the same bundle id could inherit this grant — but code that already runs under the user's account can read `~/.therascript` anyway. `verify-bundles.sh --app` fails the release if the requirement, the seal or the German `NSMicrophoneUsageDescription` regresses. No entitlements are applied (an `app-sandbox` entitlement would break `~/.therascript` and every subprocess).

**Keychain.** The app does not access the keychain. Up to v0.12.2 the fuse `EnableCookieEncryption` was on, and Electron read «Therascript Safe Storage» from the login keychain on every start, before `app.ready`. For ad-hoc signed apps macOS stores two conditions on such an item: the designated requirement and, in the `partition_id` ACL entry, the CDHash of the version that created it. The stable requirement satisfies only the first, so every new version triggered a password dialog that blocked the start. The fuse is off and `verify-bundles.sh --app` fails if it comes back. The old item stays in the login keychain of existing users; it is unused and holds only a random key. Any use of Electron's `safeStorage` would bring the dialog back.

## Gatekeeper

Because the app uses an ad-hoc signature (not notarized by Apple), macOS blocks the first launch of a browser-downloaded version. Users allow it once per downloaded version:

1. Open the app — macOS shows «"Therascript" Not Opened» with «Done» / «Move to Bin»; click «Done»
2. System Settings → Privacy & Security → «Open Anyway» («Dennoch öffnen»), confirm with password or Touch ID

The approval covers every file of the bundle, including the bundled ML tools, as long as each file is owner-writable (`verify-bundles.sh` gate).

**Safety net at runtime (Issue #168, ADR-009 decision 6).** `ToolHealthService` reads the quarantine mark (`/usr/bin/xattr -p com.apple.quarantine`) of every program file under `Contents/Resources/{whisper,crispasr,llama,bin,ml_sidecar}` (`TOOL_DIRS`; `whisper` and `crispasr` share the tool `asr`) — executables, `.so`, `.dylib` and read-only files (~600 of ~17'000 files, ~0.25 s, found via one `/usr/bin/find`) — in the background at startup; the task queue waits for it (`startToolCheck` → `TaskQueueService.holdUntil`, max. 10 s), the UI does not. A file whose mark lacks flag 0x40 (user approved) is blocked. If the app itself is approved (main executable carries 0x40 or no mark), the app restores the owner-write bit (`/bin/chmod u+w`) and deletes the mark (`xattr -d`) on exactly those files — never without the user's approval. Whatever stays blocked shows `ToolsBlockedBanner` (affected features, way without terminal: re-download, replace, «Dennoch öffnen»; the terminal command only behind «Hilft das nicht?»). At runtime a tool that ends with `SIGKILL` without our own timeout/abort (`SubprocessResult.exitSignal`) triggers a targeted recheck (`throwIfToolBlocked`); only a confirmed block turns into the readable message (`shared/tool-blocked.ts`) — an out-of-memory kill stays a normal error. Such failures do not count toward the 3-retry limit; a blocked summarization fails its task (session stays in review) and can be re-run from the Review editor (`summary:regenerate`). Only testable with a real browser download and Finder launch. Right-click → Open no longer bypasses the block on macOS 26. Details and the manual release check: ADR-009; end-user wording: `scripts/release-install-guide.md` and `website/installation.html`.

## AI connections

The user decides which AI application may read or change which patient dossier ([ADR-012](../decisions/012-ai-connections.md), [ai-connections.md](../features/ai-connections.md)). Claude Desktop and Claude Code reach the app through `therascript-mcp` and the Unix socket `~/.therascript/run/mcp.sock` (folder 0700, socket 0600). Before reading a request, the app checks the Apple signatures of the peer and of its parent processes (`src/main/ai/judge.ts`); what the peer says about itself does not count. A connection holds rights per patient dossier and is read on every call. So changed rights and a deleted connection (Settings → KI-Verbindungen) apply from the next call on. Deleting a connection withdraws its open request and leaves the entry in the AI application's settings, so the application can ask again. When a connection changes, the form of its open request restarts from the saved state, so accepting cannot bring back revoked rights.

**Limit of the caller check:** it keeps other AI applications and accidental access out. It does not stop a malicious program of the same macOS user: the check sees what runs behind the parent PIDs at the time of the check, not who started the helper, and a parent can replace itself with `execv`. Such a program can also read the files in `~/.therascript/` directly, which the request dialog says.

### Reading a patient dossier (#261)

Four tools read: `stammdaten_lesen` (diagnoses and medication, unchanged as recorded), `eintraege_auflisten` (15 entries per page, oldest first, with date and summary), `eintrag_lesen` (date, summary, speakers, transcript; 40,000 characters per page) and `eintraege_durchsuchen` (exact wording, see Search below). An entry is readable if it has status `review`, is not being deleted and lies in at least one dossier the connection may read. `AiReadRepository` enforces this in the SQL join and never selects names, birth date, note, `title_plain`, `summary_plain` or `error_message`. **Titles never go out**, not in lists, reads, search hits or answers of the writing tools, and the search does not look in them: an entry is identified by its date and entry ID. Between the check that counts for an answer and the finished text there is no `await`, so revoking, deleting and unassigning always win.

**Redaction** (`src/main/ai/aiRedaction.ts`) happens at answer time; stored data stays unchanged, so a term added to the Sperrliste applies from the next call. Summary and transcript lose: every original a chip or the `entity_map` carries in the same entry (numbered token only for the exact text of a chip, otherwise `[PERSON]` and the like), the values of both placeholder snapshots, the Sperrliste, the single words of multi-word person names (from two letters, capitalised only, except inside e-mail and web addresses) and the base form of a person name recorded with a trailing «s» («Annas» → «Anna»). The different apostrophe characters count as one. A term also counts when part of it already stands as a placeholder («[PERSON 1] Tobler»): it is matched against the clear text the numbered placeholders stand for, and the rest is replaced without a number, for notes too. Generated speaker labels («Person A») stay as they are. Speaker labels and the scope line pasted from other sessions are neutralised. A custom speaker role is redacted too. An entry whose file or `entity_map` is broken is refused; the log names only error type and code.

**Search (#262).** `eintraege_durchsuchen` looks for the exact wording in summary and transcript of every readable entry, or of one dossier. Its only source is the same redacted text `eintrag_lesen` returns. It never reads the search index and never pre-filters in clear text, because a hit or a miss would give the clear text away. `AiReadService.scan` goes entry by entry, newest first, yields to the event loop between entries and keeps only IDs. `searchResult` then checks the rights again and redacts the hits anew, synchronously, so changes made during the scan apply. One call ends after 10 entries with hits or 10 seconds; `fortsetzung` continues. The search text is neither repeated nor logged.

**Residual risks:** names that were never recognised; compounds («Müllerstrasse»); names split at a line end by a hyphen; a single-letter name part; phone numbers written differently; a placeholder number in a summary whose meaning changed since the text was written (as in the pseudonymized copy); diagnoses and medication go out as recorded, including names in them.

### Changing an entry (#263)

`eintrag_aendern` changes title, summary and transcript of a readable entry if the connection has the right to write in at least one dossier of the entry. Title and summary are replaced as a whole; the old title is never read, so writing one does not depend on it. The transcript takes a list of corrections `{alt, neu}`: `alt` must occur exactly once in the text `eintrag_lesen` returns. One call is saved completely or not at all.

- **Checks** (`src/main/ai/AiWriteService.ts`): the open Review editor saves first (at most 3 s); after that, rights, comparison with the current text and saving run without an `await`. Title and summary are refused while a summarization task is pending or running.
- **Structure** (`aiTranscriptPatch.ts`): line breaks, speakers, timestamps and placeholders must stay the same and in the same order, and no line may become empty or be newly filled. Only characters in text nodes change; chips with their original, speakers, timestamps and `entity_map` stay.
- **Redacted text stays as stored.** What the AI application saw as a placeholder keeps its wording (`aiFieldRestore.ts` puts it back into the summary). Nothing is taken over from the old title: a numbered placeholder in a new title stays a placeholder with its current meaning in the entry, one without a number is refused. A change that would make such a wording readable, for example a letter glued to the placeholder, is refused. The 120 and 2,000 character limits apply to the text as sent, so the stored title or summary can be longer. Therascript always writes a title, and a summary that differs from what was read, without comparing it to the stored one; the answer says nothing about what stands behind a placeholder.
- **Never guessing who is meant:** a placeholder without a number («[PERSON]») can stand for different wordings. If the summary and transcript of the entry hold more than one wording behind it, a new summary is saved only if each occurrence in the old summary stays in an unchanged sentence at the same position and order, and no two such places look alike; otherwise the call is refused. With one wording in the whole entry, it applies everywhere. In the transcript the placeholders cannot move, so one call must not change sentences that hold different wordings behind the same placeholder; rephrasing them («A hits B» to «A is hit by B», or exchanging two sentences) would swap the persons. A numbered placeholder means one person, except where a number was handed out again and the summary holds both the old token and that person's name in clear text; the same rule applies there. A token that stood in the summary without a recorded meaning stays unresolved. Sentence ends are detected conservatively (a line break alone ends none unless a speaker follows, and there is no break after short words like «Dr.»), which refuses more, not less. Residual risk: an application that rewrites one such sentence per call can still exchange contents between persons over several calls, and a person the entry names nowhere in summary or transcript is not counted.
- **Guessing through writing (residual risk, accepted by the publisher):** text the AI application writes is redacted on the next read like any other. A connection with the right to write can therefore write guessed names into an entry and read back which ones turn into a placeholder, including terms of the Sperrliste that come from other dossiers. This needs write access, changes the entry visibly and permanently, and rejecting such writes would give the same answer. Search has no such channel.
- **No history:** the previous text cannot be restored, and changes are not marked. Text the AI application writes is not pseudonymized.
- The log names only error type and code.

### Changing the assignment (#264)

`eintrag_zuordnen` assigns a readable entry to a further patient dossier, `zuordnung_loesen` removes one assignment. Moving an entry is the two calls in this order; if the second does not happen, the entry stays in both dossiers.

- **Rights:** assigning needs the right to write in the target dossier and in at least one dossier the entry already lies in. Unassigning needs the right to write in that dossier and in at least one other dossier the entry then still lies in.
- **Order of checks** (`AiWriteService.changeAssignment`): entry readable, target readable, target writable, current state, rights of the entry. The order is part of the leak protection. There is no `await` between the checks and the write, and the write goes only through `SessionDossierService`, as in the app.
- **No leak:** unknown and forbidden answer alike, and assignments to dossiers the connection may not read influence no answer. So unassigning is also refused when the entry would still lie in such a hidden dossier, without saying so.
- **Residual risk:** assigning makes the entry readable for every connection that may read the target dossier, including clear text that was not recognised. The connection request says so.
- **Lost on unassigning:** the speaker assignments of that dossier, and a Markdown file copied last that was made from the entry or the dossier is deleted. There is no undo.

### Notes (#265)

A [note](../features/notes.md) is plain text the user or a connected AI application wrote. `notiz_ablegen` stores one, `notizen_lesen` returns the notes of one dossier (2 per page, newest first), `notiz_aendern` replaces the text of one, also of a note the user wrote and has pseudonymized. No tool deletes a note or changes its assignment. A change cannot be undone; the access log records it without any text.

- **Storing** needs the right to write for every linked object: each entry in at least one of its dossiers, each dossier itself. Otherwise nothing is stored; the answer names the position in the list, and hidden and unknown answer alike.
- **Reading** returns a note only if it has at least one dossier and the connection may read **all** of them (`AiReadRepository.noteIds`). Hidden notes are not counted and never mentioned. **Changing** needs the right to write on all of them (`noteAccess`).
- **No titles:** a note's own title is never selected for an AI application, and no tool sets one.
- **Pseudonymization first:** reading and changing require `notes.unchecked = 0` (`AiReadRepository`). A note with text the user wrote or changed since the last run is answered like an unknown one. Notes the AI application created are 0 until the user changes their text. Removing a placeholder does not change the clear text and keeps the note readable.
- **Redaction** (`ai/noteRedaction.ts`) happens at every read, on the text with placeholders. Sources: the note's own placeholders and `entity_map`; the Sperrliste; first, last and full name and the birth date (usual spellings) from the master data of the note's dossiers and of the dossiers it was removed from (`note_former_dossiers`, as long as they exist); self-defined roles of their people; every value replaced in the entries of those dossiers and in the entries the note was made from or once shared a dossier with (`note_sources`). Replacements never carry a number. If a source cannot be read, the text is held back.
- **No overwriting of unseen text:** `notiz_aendern` needs the `stand` returned by the read (revision plus a hash of the redacted text, so a changed Sperrliste or source also makes it stale). The open editor saves first; after that there is no `await` up to saving. Hidden clear text is put back into the new text or the change is refused; every placeholder that hides text must stay, and one without a number must occur exactly as often as before (a further one could mean another person). The note's own placeholders (`restoreChips`) must each occur exactly as often as before; they get their originals back. Where one token stands for different spellings, or for a chip and literal text, it may only stay in unchanged places. The canonical `entity_map` name is never filled in. A note from which redaction removes text without leaving a placeholder cannot be changed.
- The text is untrusted: the app shows it as plain text (no Markdown, no links, no resolved placeholders) and never logs it.
- **Residual risks:**
  - Detection misses values; they reach the AI application as clear text unless another source knows them. The same holds for a placeholder the user removed.
  - Names from a deleted session or PDF document that the user typed into a note and no placeholder replaced reach the AI application, unless they are in the Sperrliste or replaced in another entry of the note's dossiers. The note stays readable (decision of the publisher).
  - Deleting a patient dossier deletes its names, birth date and roles. In a note that was also assigned to another dossier, they are redacted afterwards only if the Sperrliste or an entry knows them. Nothing of the deleted master data is kept for redaction.
  - Names never recognised and not among the sources stay in clear text, as do names typed into the chat.
  - **Guessing through writing:** a connection with the right to write can store a note with guessed values and read back which ones turn into a placeholder. This covers Sperrliste terms and replaced values from other entries, and also **name and birth date of the dossier**, which no tool returns directly. A list of candidate dates fits into one note. The notes stay visible to the user, who can delete them, and the access log records each call.
  - A note made before redaction knew a source can have been read earlier with that value in clear text.

### Access log (#266)

Every tool call of a connected application writes exactly one row into `ai_accesses` (`callAiTool`), before the answer leaves: time, tool, whether it changed something, and the IDs of the entries, dossiers and notes that passed the permission check and that the answer says something about. An ID or tool name the application sent and that did not pass the check is never stored, so the log carries no free text. A call without a connection or with an unknown tool name leaves no row. Writing tools record immediately before saving and take «changed» back only when certainly nothing was saved. If the row cannot be written, there is neither content nor change. Residual risk: with `synchronous = NORMAL` a power failure can lose the last rows.

### Linked literature (#284)

`literatur_auflisten`, `literatur_inhaltsverzeichnis`, `literatur_lesen` and `literatur_durchsuchen` reach a [work](../features/literature.md) only while it is linked, directly or through an entry, to a patient dossier the connection may read (view `literature_in_dossiers`); only the current text (`gen = text_gen`) of a work that is not being removed. Text, title, author, year and table of contents go out **unredacted**: no redaction and no Sperrliste apply.

- A link through an entry counts in every state of the entry; the entry ID is named only if the entry is readable.
- Unknown, removed, unlinked and hidden works give the same answer. Hidden works and dossiers are never named or counted.
- Between the rights check that counts and the finished answer there is no `await`. Only the search waits; it keeps IDs and positions and reads rights and text again afterwards. One call waits at most 45 s, including the user's decision on a request; then the exact hits count.
- The access log separates works whose content (text or table of contents) went out from works of which only title, author, year, size or state was named. An ID is in the first list exactly when content of that work is in the answer. The overview given instead of the text of a long work holds no text and no chapter title.
- **Residual risks:**
  - A work can contain instructions aimed at an AI, also invisible ones. Answers and server instructions mark it as content, but a connection with the right to write could still follow them and change entries. There is no technical protection.
  - A report with patient data stored as literature, or a title taken from the file name, goes out in clear text.
  - Linking widens access for every connection that may read the dossier. A link through an entry also opens the work for every dossier the entry is assigned to later, including by `eintrag_zuordnen`.
  - Hits by meaning fill the limit also when nothing fits; the answer says so.
  - What was read stays with the provider after unlinking or removal.
  - Text an AI application quotes into a note is redacted like any note text.
  - Copyright of texts sent to a provider is not assessed.

## Reading EPUB files

An EPUB is an untrusted archive parsed in the main process (`main/literature/readers/epub/`, `htmlparser2` and `yauzl`, both without native code).

| Attack | Defence |
| --- | --- |
| Huge or many large documents, wrong stated size | Limits on the stated sizes, counted again while unpacking, CRC checked |
| The same document listed many times | Counted once |
| `../` in names or links | Nothing is written to disk; links that leave the archive are dropped |
| Entity expansion, external entities | DTDs are not processed |
| Deep nesting | Parsing stops at 1,000 levels and at a budget of end tags times depth |
| Script or HTML in the text | Only text nodes are kept, shown as React text |
| Links to the network | Nothing is loaded |

A limit hit only while a part is read makes that part count as failed; the work continues.

## Preload Security

The preload script (`src/preload/index.ts`) uses `contextBridge.exposeInMainWorld` to expose exactly two objects to the renderer:

- **`window.electron`** — The `@electron-toolkit/preload` API (provides `ipcRenderer.invoke` and `ipcRenderer.on` wrappers).
- **`window.api`** — A structured API object with namespaced methods for each domain.

The `api` object exposes these namespaces:

| Namespace | Methods |
|-----------|---------|
| `sessions` | `list`, `delete`, `rename` |
| `recording` | `start`, `stop`, `sendData`, `onDuration`, `onError`, `onAutoStopped` |
| `settings` | `get`, `set` |
| `feedback` | `compose` |
| `tasks` | `getSessionTasks`, `isProcessing`, `onProgress`, `onCompleted`, `onError` |
| `blocklist` | `list`, `add`, `update`, `delete` |
| `import` | `pdf`, `showPDFDialog`, `getPathForFile` |
| `review` | `load`, `save`, `exportClipboard` |
| `speakers` | `people`, `customRoles`, `addPerson`, `changeRole`, `removePerson`, `view`, `names`, `assign`, `swap` |
| `system` | `aboutInfo`, `uninstall`, `openInFinder` |
| `modelDownload` | `status`, `checkDiskSpace`, `start`, `onStatus` |
| `appUpdate` | `getState`, `check`, `download`, `cancelDownload`, `install`, `setAutoUpdate`, `openInstallGuide`, `onState` |

Each method maps to a single `ipcRenderer.invoke` or `ipcRenderer.send` call with a specific channel name. The renderer has no access to arbitrary IPC channels, `require()`, or any Node.js API. Event listeners return unsubscribe functions to prevent memory leaks.

All IPC channels use Zod schema validation on the main process side (schemas in `src/shared/validation/`) to reject malformed payloads before they reach handler logic.

## Additional Measures

- **Spotlight exclusion** — `ensureSpotlightExclusion()` runs at startup to prevent macOS Spotlight from indexing the app's data directory (`~/.therascript/`), keeping session content out of system-wide search.
- **Retention and deletion** — Sessions are kept until the user deletes them (#202); recordings and original PDFs are deleted 24 hours after successful processing. A confirmed deletion leaves nothing recoverable in the app's files: `secure_delete = ON` plus a WAL checkpoint after every deletion, and an interrupted deletion is finished at the next start (details: [storage.md](storage.md#deleting-a-session)). Copies in backups of the Mac are out of scope; FileVault (checked at startup) protects freed disk blocks.
- **Speaker names (#257)** — The app never uses a clear name as a speaker name on its own; assigned speakers are called by role and number («Klient:in 1»). Custom roles are free text and also appear in pseudonymized copies and files; the input field warns, nothing checks them. Roles are never logged. For the numbering only a salted hash of a role is stored, so a corrected or removed role is gone from the database files; the Markdown file copied last is deleted with it (details: [storage.md](storage.md#people-and-speakers-migration-022)).
- **App category** — Registered as `public.app-category.medical` in `electron-builder.yml`, signaling to macOS that the app handles sensitive health data.
