# AI connections

The user connects Claude Desktop or Claude Code and releases patient dossiers to it. Therascript sends nothing by itself; the connected application reads through the app and can send what it reads to its provider. Decision: [ADR-012](../decisions/012-ai-connections.md), Epic #238.

## Connecting

1. Settings → KI-Verbindungen → «Einrichten» writes one entry into the AI application's settings (`aiAppConfig.ts`). Therascript must be in «Programme».
2. Restart the AI application.
3. Send it the sentence shown on the page.
4. Answer the request in Therascript (name, rights).

Setting up alone grants nothing.

## Rights

- One connection per AI application.
- Per patient dossier: none, read, or read and write. Writing includes reading.
- New dossiers are never included.
- Changes apply from the next call.
- Rights cover all areas of the application, including its cloud sessions connected to the Mac. The «Code» area of the Claude desktop app uses the rights of Claude Desktop if Therascript is set up there.

## Tools

Source: `src/shared/ai/tools.json`.

| Tool | Needs | Returns or does |
|------|-------|-----------------|
| `verbindung_anfragen` | none | Asks for a connection or for other rights |
| `dossiers_auflisten` | connection | Dossier IDs and the right for each |
| `stammdaten_lesen` | read | Diagnoses and medication |
| `eintraege_auflisten` | read | Date, summary and ID of each entry |
| `eintrag_lesen` | read | Summary, speakers and transcript of one entry |
| `eintraege_durchsuchen` | read | Hits for an exact wording |
| `literatur_auflisten` | read | Works linked to one dossier: work ID, title, author, year, state and how each is linked |
| `literatur_inhaltsverzeichnis` | read on a dossier the work is linked to | Table of contents of one work with number and size of every chapter and subchapter, at most 3,000 words per call |
| `literatur_lesen` | read on a dossier the work is linked to | Text of one work in the original wording: a chapter, the text around a place («Stelle»), or the whole work in parts («Teil») of about 40,000 characters |
| `literatur_durchsuchen` | read on a dossier the work is linked to | Sections of linked works with place and chapter, exact wording first, then by meaning |
| `notizen_lesen` | read on all dossiers of the note | Notes of one dossier with note ID and `stand`; a note the user wrote or changed only after pseudonymization |
| `eintrag_aendern` | write | Changes title, summary or transcript |
| `eintrag_zuordnen` | write on the new and one current dossier | Assigns the entry to a further dossier |
| `zuordnung_loesen` | write on this and one remaining dossier | Removes an assignment |
| `notiz_ablegen` | write on every linked entry and dossier | Stores a note |
| `notiz_aendern` | write on all dossiers of the note | Replaces the text of a note, also one the user wrote |

## What goes out

| Redacted on every read | As recorded | Never |
|------------------------|-------------|-------|
| Summary, transcript, custom speaker roles, notes | Diagnoses, medication; date, kind and ID of entries; dossier and note ID | Titles, name, birth date, note of the master data, audio, original PDF, notes without a dossier |

[Fachliteratur](literature.md) is a case of its own (#284): works linked to a readable dossier or one of its entries go out as stored, with title, author and year, without pseudonymization and without the Sperrliste, also under rights granted before. File name, format, the original file and works that are not linked never go out. There is no switch per work or connection; removing the link ends the access, what was read stays with the provider.

Custom speaker roles are redacted with what was recognised in their entry, with the Sperrliste and with name and birth date of the entry's dossiers. [Notes](notes.md) are plain text the user or an AI application wrote; they are redacted with the Sperrliste, name and birth date of their dossiers (also of dossiers they were removed from), self-defined roles of their people and what is replaced in the entries of their dossiers or in the entries they were made from. There is no new recognition run, so anything else goes out as written, including names from a deleted session the user typed into a note.

## In the app

- Notes written or changed by the application appear like any other [note](notes.md).
- Access log per connection.
- An open editor reloads when the application changes its entry ([review-editor.md](review-editor.md)).

## Code map

`swift_cli/therascript_mcp/` (built by `scripts/setup-mcp.sh`) → `~/.therascript/run/mcp.sock` → `AiGateway` → `callerCheck.ts` / `judge.ts` → `aiTools.ts` → `AiReadService` / `AiWriteService` / `AiLiteratureService` (literature search: `search/LiteratureSearch.ts`, reading text: `shared/utils/literatureReading.ts`). Wiring: `aiRuntime.ts`. UI and texts: `components/ai/`, `aiTexts.ts`.

## Public statements

README, `website/index.html#faq-ki`, `website/impressum.html#ki-verbindungen`, Settings → Daten & Datenschutz and the first-launch screen state the same points. The app texts come from `src/shared/ai/disclosure.ts`; `src/shared/__tests__/privacy-statements.test.ts` checks all five.

## Checks, redaction, residual risks

See [security.md](../architecture/security.md) «AI connections».

## What the AI application can read and change

The list per piece of data is in [ai-data.md](ai-data.md) and in Settings → KI-Verbindungen. Both are built from `src/shared/ai/inventory.ts`. `aiInventory.test.ts` fails when a database column or a tool input is not classified, when a column not listed as readable shows up in a tool answer, or when the answers to its sample data change. A value that the app computes from several columns is only caught by the last check.
