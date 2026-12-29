# Review Editor

The Review Editor is Therascript's document editing view where users inspect, correct, and refine the anonymized transcript before exporting. It is built on TipTap (a ProseMirror wrapper) with three custom node extensions that represent anonymized entities, speaker diarization labels, and time markers as atomic inline nodes.

## TipTap Foundation

The editor uses `@tiptap/react` with `StarterKit` as a base, deliberately disabling features not needed for transcript review: code blocks, blockquotes, lists, headings, and horizontal rules. This leaves basic paragraph and text editing intact while keeping the toolbar-free interface minimal.

All three custom nodes are defined as **atomic inline nodes** (`atom: true`, `inline: true`, `group: 'inline'`). Atomic nodes behave as indivisible units within ProseMirror — the cursor moves around them rather than into them, they cannot be partially selected, and they are treated as a single entity for undo/redo. This is essential because placeholder chips, speaker labels, and timestamps must not be editable as free text: their content is derived from structured attributes, not user keystrokes.

Schema and serialization of the three nodes (attributes, `parseHTML`, `renderHTML`, the chip clipboard plugin) live in `extensions/transcriptNodes.ts`; the extension files only add the NodeView. Each uses `ReactNodeViewRenderer` to delegate rendering to a React component, giving full control over appearance and interaction while ProseMirror manages the document model. `renderHTML` therefore only feeds serialization — chiefly the HTML clipboard flavor — and tests (`createTestEditor`) run against the same schema as the app.

## Custom Extensions

### placeholderChip

Represents an anonymized entity in the transcript. Each chip replaces a piece of sensitive text (a name, location, date, etc.) with a typed, numbered placeholder.

**Node attributes:**

| Attribute  | Type   | Default    | Description                                                                 |
|------------|--------|------------|-----------------------------------------------------------------------------|
| `entityId` | string | `''`       | Unique identifier linking all occurrences of the same entity (e.g. `person-3`) |
| `type`     | string | `'PERSON'` | One of the 7 placeholder types: PERSON, ORT, DATUM, KONTAKT, ORGANISATION, MEDIZINISCH, SONSTIGES |
| `number`   | number | `1`        | Sequential number within the type (e.g. PERSON 1, PERSON 2)                |
| `source`   | string | `'ner'`    | How the entity was detected: `ner` (automatic NER), `blocklist`, or `manual` |
| `original` | string | `''`       | The original sensitive text that was replaced. Never rendered to or read from HTML (see [Copy and paste inside the editor](#copy-and-paste-inside-the-editor)) |

**Rendering:** The `PlaceholderChipView` component renders each chip as a color-coded inline badge showing the type and number (e.g. "PERSON 1") plus a small source icon. Each of the 7 types has a distinct background/text color combination defined via Tailwind theme tokens (`bg-chip-person-bg`, `bg-chip-ort-bg`, etc.). When selected in ProseMirror, the chip shows a ring highlight.

**Tooltip on hover:** Hovering over a chip reveals a fixed-position tooltip (portaled to `document.body`) displaying the original sensitive text. The tooltip is positioned above the chip by default, falling back to below when there is insufficient space above. Horizontal clamping prevents the tooltip from overflowing the viewport edges.

**Source indicators:** A small emoji icon on each chip indicates the detection source:
- NER (automatic): robot icon
- Blocklist: book icon
- Manual: pencil icon

### speakerLabel

Marks the beginning of a speaker turn in audio transcripts, produced by the diarization pipeline.

**Node attributes:**

| Attribute | Type   | Default      | Description                                |
|-----------|--------|--------------|--------------------------------------------|
| `speaker` | string | `'A'`        | Internal speaker identifier (A, B, C, ...) |
| `label`   | string | `'Person A'` | Stored label, shown while the speaker is not assigned; never a resolved name |

**Rendering:** The `SpeakerLabelView` component shows the name of the assigned person, otherwise the label, as a button that opens the choice of people (see [Speakers](#speakers-257)); in the transcript it is the name line of a bubble (see [Reading column and speaker bubbles](#reading-column-and-speaker-bubbles)). The node is non-editable (`contentEditable={false}`) and not selectable on its own (`selectable: false`).

### timestamp

Marks a point in time within the audio transcript, anchoring text to the original recording timeline.

**Node attributes:**

| Attribute   | Type   | Default      | Description                              |
|-------------|--------|--------------|------------------------------------------|
| `seconds`   | number | `0`          | Time offset in seconds from recording start |
| `formatted` | string | `'00:00:00'` | Pre-formatted display string (HH:MM:SS) |

**Rendering:** The `TimestampView` component renders timestamps as `[00:12:34]` in a monospace font at a smaller size, using tertiary text color. Non-editable.

## Editor Header

Sessions, PDF documents and notes share one header (`components/review/ItemHeader.tsx`), as wide as the content column, with no close button (back: ‹, ⌘[ or Esc). Notes: [notes.md](notes.md).

- **Row 1** (the page bar, `components/shell/PageBar.tsx`: 44 px including its line, the same as the side panel tabs; never wraps): kind icon (microphone, document), title (editable, only as wide as its text so the window can be dragged beside it; starts at 56 px like row 2, further right while the app sidebar is collapsed; one line with ellipsis, the full title as tooltip, scrolls sideways while editing), then the borderless icon buttons (`components/common/iconButton.ts`):
  - **Copy** (split button, group «Kopieren»): the left half («Pseudonymisiert kopieren» / «Klartext kopieren») copies the text at once, see Clipboard Export. The arrow «Kopieroptionen» opens a menu with the same text copy and «Pseudonymisiert als Datei kopieren» / «Klartext als Datei kopieren» (#246, see Markdown File Export). The two halves fill on hover; in the Klartext view both keep the fill and border of the view toggle's warning colors.
  - **Delete** («Eintrag löschen»): confirmation dialog, then back.
  - **«Übersicht ein-/ausblenden»**: the right side panel; laid over the content when the window is narrow.
- **Row 2:** date (recordings: date and time, not clickable; PDFs: document date, click to change), dossiers, «+ Zuordnen» and «Sprechernamen aus: …» (only with speakers and several dossiers, see [Speakers](#speakers-257)).

## Reading column and speaker bubbles

- **Column:** summary and transcript (PDF text too) run in one centred column of at most 70 characters (`constants/readingColumn.ts`), in 16px with line height 1.625. Item header and footer keep the full width. Note text and literature use the same column.
- **Bubbles:** in a transcript with speaker labels every paragraph is a chat bubble (`extensions/speakerBubbles.ts`), at most 86 % of the column wide (94 % if the column is narrower than 32rem). The name stands on its own line at the top and still opens the choice of people. Speakers assigned to the user («Therapeut:in 1 (Ich)») are on the right with a grey background, all others on the left with a border. No avatars.
- **Which speaker:** the first label of the paragraph; without one, the last label above it, so Enter gives a follow-up bubble without a name. Text before the first label, PDF documents and notes stay plain.
- **Display only:** decorations and CSS. The stored document, clipboard, autosave and search are not affected; a change of assignment only moves the bubbles (`setSpeakerBubbles`, a meta-only transaction, sent again after every load).
- **Whitespace around the name** (`speaker-gap-before`, `speaker-gap-after`): ProseMirror keeps spaces (`break-spaces`), so they are taken out of the layout without collapsing them. Both stay in the text flow: the space above the name has `font-size: 0` and the name line a negative top margin, the space after it a negative left margin. Do not use `white-space: normal` here: Chromium then deletes the collapsed spaces together with the speaker label next to them on a single Backspace. Do not use `position` or `float`: typing over a selection that includes the name then turns the placeholder chips of the bubble into plain text. Do not set `font-size: 0` on the space after the name: the text cursor disappears. An `inline-block` breaks Home and End. jsdom shows neither; check changes in a real Chromium.
- **TipTap base rules** (`white-space: break-spaces`, gap cursor, hidden selection) are static in `assets/main.css`, outside any `@layer`, and every editor is created with `injectCSS: false`. The `<style>` that TipTap injects is shared by all editors and is removed when one is destroyed before the next is attached, which broke the bubbles after going from one session to another. `__tests__/editorStyles.test.ts` checks the option and that the rules match `@tiptap/core`.
- **Keyboard and mouse:** the caret never rests on the name line: arrow up and left go to the bubble above, everything else (Home, a click, the choice of a person) to the start of the text, behind the space after the name, so that typed text never sticks to the name in a copy or export (`appendTransaction` in the plugin). The name line has `pointer-events: none` except for the name itself, so a click or drag beside the name reaches the text. Backspace at the start of a bubble's text removes the space after the name first, then the speaker label, and the paragraph continues the bubble above (⌘Z restores it).

## List «Pseudonymisierungen»

The first tab of the right panel (`components/editor/AnonymizationPanel.tsx`, also on PDF documents and notes) is a flat list with one entry per pseudonym, ordered by type and number:

- Line 1: placeholder, the distinct original texts joined with commas, one icon per source. It is one button that goes to the next place in the text; its click area covers the whole entry (`after:inset-0`), the buttons of line 2 lie above it.
- Line 2: «N Stellen» («i von N Stellen» for the chosen entry), «Vorherige Stelle» and «Nächste Stelle» when there are several (they wrap around), and on hover, focus or selection «Weitere Aktionen» and «Pseudonym rückgängig machen» (not in the Klartext view).

All places of the chosen pseudonym have their label marked in the ⌘F colours, the current one in orange. The marking is a ProseMirror decoration (`extensions/chipSpots.ts`, `hooks/useChipSpots.ts`): it never changes or saves the document. Esc ends it before Esc goes back (an open «Auf der Seite suchen» takes Esc first), as does a click in the text. In a narrow window the overlaid panel closes after the jump.

## Context Menu

Right-clicking inside the editor opens a custom context menu with actions that depend on what was clicked:

### On a placeholder chip (right-click on chip)

- **Rückgängig machen** (Undo anonymization): Removes all chips in the document that share the same `entityId` and restores each to its original text. The subtitle shows the chip identity and occurrence count (e.g. "Macht alle [PERSON 1] im Text rückgängig (3 Vorkommen)"). All replacements happen in a single ProseMirror transaction, so they form one undo step.

### On selected text (text selection + right-click)

- **Anonymisieren als...** (Anonymize as): A submenu with 5 entity types (Person, Ort, Datum, Kontakt, Organisation). Selecting one replaces the selection with a new placeholder chip of that type, assigned the next available number. If the selection overlaps existing chips, it auto-extends to encompass them and extracts the combined original text. Decision #151 limits manual anonymization to these 5 types (MEDIZINISCH and SONSTIGES are excluded).

- **Zur Sperrliste hinzufügen...** (Add to blocklist): A submenu with all 7 entity types. Selecting one opens a confirmation dialog (`BlocklistConfirmDialog`) showing the term, the chosen type, and a note that the term will be automatically anonymized in future sessions and retroactively applied in the current document. On confirmation:
  1. The term is added to the SQLite blocklist via IPC.
  2. The current selection is replaced with a chip.
  3. All other occurrences of the term in the document are found (case-insensitive, with bidirectional Umlaut normalization and whole-word matching) and replaced with chips sharing the same `entityId`.
  4. All replacements happen in a single transaction.
  5. The operation is tracked on an undo stack so that Cmd+Z correctly removes the blocklist entry from SQLite when the chips are undone, and Cmd+Shift+Z re-adds it on redo.

Both sections appear when right-clicking a chip while text is also selected, separated by a divider.

The context menu closes on Escape, on click outside, or after selecting an action. Position is automatically adjusted to stay within the viewport.

### Keyboard shortcut for chip removal

Pressing Delete or Backspace when a placeholder chip is selected (ProseMirror NodeSelection) triggers batch removal of all chips with the same `entityId`, identical to the context menu's "Rückgängig machen" action.

## Klartext view (Issue #203)

A global view — `'pseudonymized'` (default) or `'plain'` — chosen with `ViewModeToggle` in the `TitleBar` (icon-only segmented control «Pseudonymisiert | Klartext», icons hat with glasses and eye, names in `aria-label` and tooltip, `aria-pressed`). The control sits in the title bar, which is the head of the sidebar, right-aligned with its edge, and moves with the sidebar width. It is hidden while the sidebar is collapsed; in the Klartext view the «Seitenleiste» button then carries a yellow dot and «Klartext» in its name. It applies to all sessions and survives restarts (electron-store `viewMode`).

- **No flash in the wrong view:** the preload reads the saved view synchronously (`viewMode:getSync`) before any renderer code runs; `viewMode/viewModeStore.ts` starts with it. Unknown or unreadable values yield the pseudonymized view.
- **One source:** `viewModeStore` (a `ValueStore`) — React reads it via `useViewMode()`, the ProseMirror plugin `viewModeClipboardPlugin` via `getViewMode()`. Switching is synchronous; every visible text changes in the same frame.
- **Editor:** the same editor instance stays (undo history, autosave untouched). In Klartext it is `setEditable(false, false)` — the second argument suppresses TipTap's `update` event, which would otherwise bump the autosave counter: a view switch neither changes nor saves the session. `PlaceholderChipView` renders a chip as plain running text with its `original` (its token `[PERSON 1]` when none is stored) — no chip styling, tooltip, menu or focus stop, and no hidden token for screen readers. SelectionToolbar, chip menus, title/summary editing, «Zusammenfassung erstellen» and the side panel actions are hidden; every mutating handler in `ReviewEditor` also returns early in Klartext (`isReadOnlyView`).
- **Title and summary:** tokens there are plain text without `entityId`. `resolvePlaceholders` (shared) replaces a token only while the current EntityMap gives it the meaning recorded when the text was written (`title_entity_snapshot`/`summary_entity_snapshot`, see storage.md) — a token whose meaning changed since (type change, number reused) stays. The editor resolves against its live EntityMap; the session list reads `title_plain`/`summary_plain`, stored on every write that can change them (no EntityMap parse, no snapshot in the renderer). In the pseudonymized view, originals shown in the side panel, the chip tooltip/menus and the Sperrliste dialog are `select-none`, so a native ⌘A + ⌘C outside the editor never copies them.
- Word and pseudonymization counters are the same in both views.

## Speakers (#257)

The user assigns each speaker of a transcript to a person; rules in [patient-dossiers.md](patient-dossiers.md#people-and-speakers-257). An assignment changes metadata, not the text: it also works in the Klartext view, never touches the document and never triggers an autosave.

- **Names:** the document keeps `attrs.speaker` («A») and `attrs.label` («Person A») unchanged. `resolveSpeakerName` (`shared/utils/speakerNames.ts`) turns key, label and assignment into the shown name; without an assignment the label stays. All read paths use it: `SpeakerLabelView`, `tiptapToText` (option `speakerNames`), copy and drag, search hits.
- **Tab «Sprecher»** (`components/speakers/SpeakerPanel.tsx`) in the right panel, present as soon as the document holds a speaker node (not for PDFs or one-speaker recordings): per speaker its two longest paragraphs as shortened quotes in the chosen view (`utils/speakerExcerpts.ts`), the choice, «automatisch» for a name the app completed, «Tauschen», and «Dossier zuordnen» without a dossier.
- **Choice** (`SpeakerPicker.tsx`): opened there or by a click, Enter or Space on a name in the text. «Therapeut:in 1 (Ich)» (with several dossiers: «Gilt in allen Dossiers dieser Sitzung»), the people of the dossier, «Neue Person …», «Nicht zugeordnet»; without a dossier only the first and the last. A name the app completed is marked «automatisch» on the selected option and in the accessible name of the label in the text («Sprecher Klient:in 1, automatisch, zuordnen»). Esc closes only the choice, not the editor. The choice measures its place again whenever its content changes size and scrolls inside when the window is too low. If the people cannot be loaded, it shows an error with «Erneut versuchen» instead of a list.
- **Name in the text and keyboard:** opening the choice puts the caret behind the name; the label itself can never be the selection (`selectable: false`), otherwise the next key would delete the speaker. While the label has the focus, `SpeakerLabelView` blocks every key that would edit the text at the caret — TipTap hides these keys from ProseMirror, but Chromium would still apply them. After a choice the focus goes to the editor, so ⌘Z works; after Esc and in the Klartext view back to the label. A text selection across names can be deleted, typed over, cut and dragged as before, also when the drag that made it started on a name and left the focus there.
- **View:** with several dossiers the header shows «Sprechernamen aus: …» (`SpeakerScopeSwitch.tsx`). The choice is written to `dossierId` of the current history entry (`setSessionDossier`), so ‹ and › keep it.
- **Loading:** `hooks/useSessionSpeakers.ts` loads the assignment, and on `sessions:changed`/`dossiers:changed` only the assignment, never the document. Changes run one after another. Copy and export wait for running changes and read the current state (`loadCurrent`). If the first load fails, a toast says so and a click on a name opens nothing.
- **Names for the clipboard** and the line on their view (`speakerScopeNote`) live in the state of `speakerNamesPlugin`. Loading a document rebuilds the editor state and drops them, so `ReviewEditor` dispatches `setSpeakerNames` after each load and on every change of names, view mode or dossiers — a meta-only transaction without document change or undo step.

## Clipboard Export

Copying the text (left half of the header's copy button, or its menu entry) exports the full document in the chosen view as plain text to the system clipboard via the `review:exportClipboard` IPC channel (which calls `clipboard.writeText` in the main process).

The serialization logic (`serializeDocument`) converts the TipTap JSON document to plain text:
- **Placeholder chips** become their bracket notation: `[PERSON 1]`, `[ORT 2]`, etc. — in the Klartext view their `original` (`chips: 'original'` option of the walker; token where no original is stored).
- **Speaker labels** become `[Klient:in 1]:`, unassigned ones `[Person A]:` (audio sessions only; omitted for PDF sessions).
- **Timestamps** become `[00:12:34]` (audio sessions only; omitted for PDF sessions).
- **Regular text** is preserved as-is.
- Paragraphs are joined with newlines; only the ends of the whole text are trimmed (blank lines between paragraphs survive).
- **Several dossiers and at least one assigned speaker:** a first line says whose view the names come from (`speakerScopeNote`) — pseudonymized without a name, «Sprechernamen aus der Sicht eines von 2 Patientendossiers.», in Klartext «… von «Patientendossier: Anna Meier».». Without transcript text there is no such line. Cmd+C of the whole transcript has it too (see below), a partial copy does not.

A toast notification confirms success ("In Zwischenablage kopiert") or reports failure.

## Markdown File Export

Issue #246: the copy-as-file button puts the session on the clipboard as a `.md` **file**, the way Finder's Cmd+C copies a file, so it can be pasted into Claude (desktop app or claude.ai) as an attachment.

- **Content** (`buildSessionMarkdown`, `shared/utils/sessionMarkdown.ts`, pure, unit-tested): `# Sitzung vom TT.MM.JJJJ` (PDFs: «Dokument vom», document date), a line «Ansicht: …», one `## Patientendossier` section per assigned dossier, `## Zusammenfassung` (omitted when there is none) and `## Transkript` — paragraphs with speakers (`[Klient:in 1]:`, unassigned `[Person A]:`) but **without timestamps**, through the one walker `tiptapToText`. With several dossiers and an assigned speaker, a line under the heading refers to the dossier the names come from («Sprechernamen aus der Sicht von «Patientendossier 1».», in Klartext with its name; omitted without transcript text). Everything is in the chosen view, read at click time (summary resolved like on screen, `resolvePlaceholders`). The session title is in neither view part of the file: it can hold clear names even when pseudonymized (typed by the user, or the file name of a PDF without a summary).
- **Master data:** dossier fields are never pseudonymized. In the pseudonymized view only Diagnosen and Medikation go into the file and the dossiers are numbered («Patientendossier 1/2»). The roles of assigned speakers appear in both views, custom ones included. In Klartext every filled field (ID, birth date, diagnoses, medication, note) under the dossier's name.
- **File name:** kind and local time, «Sitzung 22.12.2026 14.30.md» or «Dokument 22.12.2026 14.30.md» (`sessionMarkdownFileName`; a PDF with a document date: «Dokument 04.03.2025.md»). Never the title, in neither view: it can hold clear names, and a file name is visible without opening the file.
- **Main process** (`review:exportMarkdownFile`, `exportMarkdownFileToClipboard` in `ipc/review-handlers.ts`, file and clipboard in `services/MarkdownExport.ts`, shared with the dossier export #247): validates the name (`ReviewExportMarkdownFileSchema`, a plain `.md` name of at most 255 UTF-8 bytes), empties `~/.therascript/export/`, writes the file (mode 0600) into a new randomly named subfolder — the neutral file names repeat, and an old reference must point to nothing, never to another patient's file —, then `clipboard.clear()` + `writeBuffer('public.file-url', <file URL>)`. No text flavor on purpose: a target that pastes text would otherwise get the text instead of the file (or both). Only the latest export exists; it is removed on the next export (of any session, dossier or note), on app start, when its session or one of the patient dossiers named in it is deleted (`onSessionsDeleted`, `onDossiersDeleted`), when something in it was removed or replaced — role of a person, person, assignment of a speaker, dossier of the session (`onExportOutdated`, #257; additions do not count) — and with the uninstall (a deletion or such a change during the export makes it fail; a failed export leaves no file; the folder is under `~/.therascript`, excluded from Spotlight).
- Chromium receives the file through `clipboardData.files` (name, type `text/markdown`, content); verified with a sandboxed BrowserWindow. Finder pastes a copy.

Toasts: «Datei in Zwischenablage kopiert» / «Kopieren fehlgeschlagen».

### Copy and paste inside the editor

**Klartext view:** `viewModeClipboardPlugin` (`extensions/viewModeClipboard.ts`) replaces every chip by plain text (`original`, else token) in ProseMirror's `transformCopied`, which runs for Cmd+C, Cmd+X and the start of a drag before both flavors are built. text/plain and text/html therefore carry the clear names as ordinary text — no chip markup, so pasting Klartext anywhere (also back into a session) yields ordinary text; only speakers copied in the same open session stay speakers (see below). The editor is read-only there; the plugin turns Cmd+X into a copy without deleting. In the pseudonymized view the slice passes unchanged and everything below holds exactly as before.

Cmd+C / Cmd+X on a selection in the pseudonymized view writes two clipboard flavors, both pseudonymized:

- **text/plain** — the custom `clipboardTextSerializer` (`serializeClipboardText` in `utils/clipboardText.ts`) uses the same bracket notation for chips, speaker labels, and timestamps within the copied range — copied verbatim, without trimming.
- **text/html** — ProseMirror's default serializer over each node's `renderHTML`. Chips, speaker labels and timestamps render as `<span data-type=…>` carrying their visible token as text (`[PERSON 1]`, `[Klient:in 1]:`, `[00:12:34]`, via `clipboardNodeText`), so mail, Word or web forms show the same text as the plain flavor. The chip's `original` attribute is `rendered: false` and never appears in the HTML; `entityId`, `type`, `number` and `source` do (pseudonymous metadata, needed to rebuild the chip on paste).

Because `original` is not in the clipboard, a pasted chip arrives without it. `chipClipboardPlugin` (`extensions/chipClipboard.ts`) handles this:

- On Cmd+C / Cmd+X (`handleDOMEvents` copy/cut) it records the copied chips — identity and `original`, in document order. The record belongs to the editor instance and dies with it: clear names live only as long as the session is open, which also scopes restoration to that session. A drag start does not touch it — the system clipboard still holds the earlier copy.
- On paste (`transformPasted`) the chips get their `original` back only if the paste provably stems from that record: exactly the same chips in the same order. Each chip then gets its own variant back (e.g. "Ruth Gerber" vs. "Frau Gerber" under one `entityId`), not just the EntityMap's representative value.
- Any other chip HTML becomes inert text `[PERSON 1]` instead of a chip: a paste into **another session** (where `person-1` denotes a different person — before this guard, the clear name of session A's patient was carried into session B), HTML from an older app version or an external app, and copies made before the editor was closed (leaving and reopening the session, app restart). A chip without `original` would break "Platzhalter entfernen" and the EntityMap reconciliation, and the clear name of a foreign session must not enter the document.
- **Speakers** (`extensions/speakerClipboard.ts`, #257) leave the editor with their resolved name as `label` and the key `A@<uuid>`: the origin is a random value of this editor instance, renewed whenever a document is loaded. It is needed because two sessions often use the same keys. On paste, a speaker of the same origin gets its key and the label «Person A» back; any other — another session, or a copy from before the session was closed — becomes ordinary text such as `[Klient:in 1]:`, because its key would mean someone else here. Neither origin nor resolved name ever reaches the stored document; the origin travels in `speaker` because an attribute of its own would end up in every stored document.
- **View of the names:** a copy that leaves out nothing of a transcript with speakers (Cmd+A, or a text selection of all content) starts in both flavors with the same line as the copy button. Pasted back into the open editor, also with Shift+Cmd+V, or after an internal drag, `dropScopeNote` removes it again; the origin in the HTML flavor tells where the copy comes from. The line is dropped only if the last copy (or the drag itself) was led by it — the same words copied as part of the transcript stay. In another session it is ordinary text.
- After every paste and drop, `ReviewEditor` runs `reconcileEntityMapWithDoc`: pasted chips can bring back an entity removed from the EntityMap since the copy, and without its entry `getNextNumber` would hand out the same number again (entityId collision).

Pasting with Shift+Cmd+V uses the plain flavor and always yields text. Dragging a selection within the editor keeps the chips: ProseMirror drops the dragged slice itself, originals included, but as `transformCopied` left it. The plugin recognizes it by its identity, leaves the chips alone and only restores the speakers. Chips and speakers therefore share **one** plugin: a second one replacing the slice first would turn the dragged chips into text. A selected single chip (NodeSelection) copies as its token in both flavors.

All text outputs of a transcript — this export, the Cmd+C serializer (both flavors) and the LLM input for the summary (`tiptapToPlainText`, without speaker labels/timestamps, one trimmed line per non-empty paragraph) — run through one walker, `tiptapToText` in `src/shared/utils/tiptapToText.ts`, and render chips via `formatPlaceholderToken`. New node types or format changes belong there, not in the callers. `formatPlaceholderToken` (`[PERSON 1]`) is not the same as the renderer's `formatPlaceholderLabel` (`Person 1`, localized UI label).

## Undo / Redo

Standard ProseMirror undo/redo is available via **Cmd+Z** (undo) and **Cmd+Shift+Z** (redo). The footer status bar shows them in German with macOS symbols («⌘Z Widerrufen · ⇧⌘Z Wiederholen»). Opening a session never saves it: `setContent` runs with `emitUpdate: false`, so only a user edit reaches `review:save`. In a narrow editor (row narrower than 760 px, 930 px with the app sidebar collapsed) the right panel overlays the content instead of sitting beside it; Esc closes it first.

The initial document content loaded from disk is not undoable — the editor resets its undo history after loading by creating a fresh `EditorState` with the loaded document but empty history.

Blocklist quick-add operations receive special undo/redo handling: when chips from a blocklist addition are undone, the corresponding SQLite blocklist entry is deleted. When they are redone, the entry is re-added. This keeps the blocklist database in sync with the document state across undo/redo cycles.

## Auto-Save

The editor auto-saves to disk 2 seconds after the last edit (debounced via `useAutoSave`). The save writes the TipTap JSON document to the filesystem and updates the entity map in SQLite. The footer status bar shows the current save state: "Speichern..." while saving, or "Gespeichert vor Xs" / "Gespeichert gerade eben" after completion.

## Changes from outside the editor (#263)

A connected AI application can change the open entry. The editor reloads it on `summary:changed`: title and summary are refreshed, and the transcript is applied as a difference (`utils/applyExternalDocument.ts`), so cursor and undo history stay and ⌘Z only undoes your own input. Nothing is saved again. Unsaved input wins: the transcript is then not reloaded and your version is saved; a title or summary you are editing stays until you leave the field.

## Navigation

The editor is the page of the route `{ kind: 'session', sessionId, dossierId?, focus? }` (Epic #192, `src/renderer/src/navigation/`). Users open it by clicking a row of «Einträge» or a timeline card in `review` status; the page remembers it on its history entry (`anchorId`). Opening works during a recording too.

The header button that shows or hides the editor's right panel (tabs «Pseudonymisierungen», «Sprecher», «Verarbeitung», «Literatur»; shared with the other detail views, see [patient-dossiers.md](patient-dossiers.md#side-panel-290)) is labelled «Übersicht ein-/ausblenden» (`aria-pressed`, setting `sidePanelOpen`) — distinct from «Seitenleiste», the app sidebar toggle in the title bar. Pressing Esc while editing the title only cancels the title edit; it does not leave the editor.

There is **no close button** (decision in Epic #192, as in the approved prototype). Users go back with ‹ in the title bar, ⌘[ («Gehe zu → Zurück») or Esc (menu commands are ignored while a modal dialog is open; the focused element is blurred before every page change, so a title being edited is saved); «Zurück» remains only in the load-error view. `RouteView` passes `onBack = back({ fromEntryId, fallback: sessions })`: it acts only while the editor is still the current page (a deletion may already have removed the entry from the history) and falls back to the sessions list if the history holds nothing. Back on the list, the scroll position is restored and the card you came from is highlighted. The list reloads on its own via `sessions:changed` — a title edit in the editor shows there without a manual refresh.

## Jump to a search hit (#209)

A hit from the search opens the editor with `route.focus` (`SessionFocus` = the hit's `SearchFocus`, see [search.md](search.md#opening-a-hit-and-coming-back-209-ak-1112)). `ReviewEditor` resolves it against the **current** document once it has loaded (and again when another hit of the same session is opened while the editor is mounted):

- **Plugin** `extensions/searchHighlight.ts` (in `EDITOR_EXTENSIONS` and `createTestEditor`): decorations only — for an **exact** hit a node decoration `search-hit-paragraph` («als ganzer Absatz hinterlegt», prototype) only on the paragraphs of `paraFrom..paraTo` that contain a marked word (from `ranges`; the whole section — several paragraphs, in a short session the whole session — was too broad, second visual review); for a hit **by meaning** (no `ranges`) a subtle `search-hit-paragraph-semantic` on every paragraph of the section (a 3 px bar in the left margin, no background); inline decorations `search-hit-term` for exact words and a node decoration `search-hit-chip` on a chip a word falls into (partly or wholly). The meta-only transaction (`addToHistory: false`) changes neither document nor selection: TipTap emits no `update`, so there is no autosave, no `review:save` and no new `search_rev`. The decorations only set classes — never text, `title` or `aria-*` — so in the pseudonymized view a chip stays its placeholder.
- **Offsets → positions** (`paragraphTextMap`, `mapTextRange`): the same rule as `paragraphSearchText` in the main process — text counts with its UTF-16 length (as ProseMirror does, so emoji and decomposed umlauts line up), a chip with `original.length` (without an original with its token), speaker and timestamp nodes count zero. A parity test compares both.
- **Robust against edits** (`resolveSearchFocus`): if the text at the first range still equals the `anchor` (normalized like the search) — or, for hits by meaning, one of the paragraphs still contains it — the delivered paragraphs and ranges apply — except for a hit from an earlier version of the session (`fromEarlierVersion`), whose paragraph numbers belong to the old text and are skipped. Otherwise the anchor is searched in the current document, nearest paragraph to the original first; if it is gone, the session opens at the top with a neutral info toast «Die Fundstelle gibt es in der aktuellen Fassung nicht mehr.». A resolved focus is consumed (`onFocusConsumed` → `consumeFocus` drops it from the route), so a later return to the session neither highlights nor reports it again.
- **Title / summary hits** highlight the title row or the summary block (`search-hit-field`) instead.
- **Scrolling:** the paragraph holding the first mark (by meaning: the first paragraph of the section) is scrolled to the centre (`scrollIntoView({block:'center'})`); for 1.5 s after the jump a `ResizeObserver` on the summary above (same scroll container, loads late) re-centres it. An open overlay panel (narrow column) is closed so it does not cover the hit. Focus goes to the text area (`tabIndex=-1`, no selection), and a polite live region announces «Fundstelle in Absatz 4 von 40 hervorgehoben.» (by meaning «Fundstelle ab Absatz 4 von 40 …»; with «…, nach einer Bearbeitung wiedergefunden» after relocating) — never the text itself.
- **Ends** with the first edit (`docChanged` in the plugin; the field highlight on the next edit counter) or the first scroll by the user (wheel, touch, scrollbar click, scroll keys outside the text), as in the prototype. There is no «Fundstelle n von m» stepper (not in the prototype); each of up to three hits per document is its own entry in the result list.
- **Esc order:** search window → popovers/overlay panel → editor. The window takes Esc for itself (`preventDefault` + `stopPropagation`); the editor's window-level Esc handler ignores prevented events.

## Backend (Main Process)

The `ReviewService` class handles loading and saving:

- **Load** (`review:load`): Reads the anonymized TipTap JSON document from the filesystem path stored in the session record. Only sessions in `review` status can be loaded. Returns the document, entity map, session type, and title.
- **Save** (`review:save`): Writes the TipTap JSON document back to disk (pretty-printed) and updates the entity map in the database.
- **Export to clipboard** (`review:exportClipboard`): Writes the provided plain text string to the system clipboard.
- **Export Markdown file** (`review:exportMarkdownFile`, #246): Writes `{fileName, markdown}` to `~/.therascript/export/` and puts only that file on the clipboard.

All IPC arguments are validated with Zod schemas (`ReviewLoadSchema`, `ReviewSaveSchema`, `ReviewExportClipboardSchema`, `ReviewExportMarkdownFileSchema`).
