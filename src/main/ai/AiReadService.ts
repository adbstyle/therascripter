import type Database from 'better-sqlite3'
import { readFileSync } from 'fs'
import { AiReadRepository, type AiEntryRow } from '../db/repositories/AiReadRepository'
import { BlocklistRepository } from '../db/repositories/BlocklistRepository'
import { SessionSpeakerService } from '../services/SessionSpeakerService'
import type { SessionType } from '../../shared/types'
import type { BlocklistEntry } from '../../shared/types/NerTypes'
import type { AiNoteTarget } from '../../shared/types/AiNote'
import { PRESET_ROLES } from '../../shared/utils/speakerRoles'
import { tiptapToText } from '../../shared/utils/tiptapToText'
import type { TipTapDocument } from '../../shared/types/TipTapDocument'
import { createRedactor, type Redactor } from './aiRedaction'
import { TRANSCRIPT_TEXT } from './aiTranscriptPatch'
import { describeError } from './describeError'
import { ENTRIES_PER_PAGE } from './aiReadFormat'
import { findPlaces, type AiMatcher, type AiPlaces } from './aiSearch'

/**
 * Was eine KI-Anwendung lesen darf, fertig geschwärzt (#261). Titel gehen nie
 * hinaus, ein Eintrag ist durch Datum und ID bestimmt. Alles hier ist
 * synchron: zwischen der Rechteprüfung und dem fertigen Text liegt nie ein
 * `await`, Entzug, Löschen und Lösen gewinnen deshalb immer. Gespeichert wird
 * nichts, später erfasste Begriffe der Sperrliste gelten sofort. Ausnahme ist
 * `scan` (#262): es gibt zwischen Einträgen frei und liefert nur IDs. Was
 * hinausgeht, baut `searchResult` danach synchron neu.
 */

export const SEARCH_BUDGET_MS = 10_000
export const HITS_PER_ANSWER = 10

export type AiEditable =
  | { readable: false }
  | {
      readable: true
      row: AiEntryRow
      document: TipTapDocument
      redact: Redactor
      /** Die Zusammenfassung, wie die KI-Anwendung sie liest. */
      summary: string | null
    }

export const NOTES_PER_PAGE = 4

interface EntryHead {
  id: string
  type: SessionType
  day: string
  dayIsImport: boolean
}

interface EntryTexts {
  readable: true
  summary: string | null
}

export type AiListItem = EntryHead & ({ readable: false } | EntryTexts)

export type AiEntryView = EntryHead &
  (
    | { readable: false }
    | (EntryTexts & {
        transcript: string
        dossiers: { publicId: string; speakers: { label: string; role: string | null }[] }[]
      })
  )

export type AiReadableEntry = Extract<AiEntryView, { readable: true }>

/** Eine KI-Notiz (#265); `readable: false`: nicht sicher zu schwärzen. */
export type AiNoteItem = {
  /** Nur für das Zugriffsprotokoll (#266); geht nicht an die KI-Anwendung. */
  id: string
  day: string
  entries: EntryHead[]
  publicIds: string[]
} & ({ readable: true; text: string } | { readable: false })

export interface AiNotePage {
  total: number
  pages: number
  items: AiNoteItem[]
}

export interface AiEntryPage {
  total: number
  pages: number
  items: AiListItem[]
}

/** Zwischenstand einer Suche: nur IDs, nie Text. */
export interface AiSearchScan {
  match: AiMatcher
  publicId: string | null
  hits: string[]
  searched: string[]
  unreadable: string[]
  pending: string[]
}

export interface AiSearchResult {
  /** Lesbare Einträge insgesamt (im Dossier, wenn begrenzt). */
  total: number
  hits: { view: AiReadableEntry; places: AiPlaces }[]
  searched: number
  unreadable: number
  pending: number
  next: string | null
}

function headOf(row: AiEntryRow): EntryHead {
  return { id: row.id, type: row.type, day: row.sortDay, dayIsImport: row.dayIsImport }
}

/** NULL → leer; kaputt oder kein Objekt → wirft (der Eintrag wird verweigert). */
function parseObject(json: string | null): Record<string, unknown> {
  if (json === null) return {}
  const value: unknown = JSON.parse(json)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError()
  return value as Record<string, unknown>
}

function readDocument(path: string | null): TipTapDocument {
  if (!path) throw new TypeError()
  const doc = JSON.parse(readFileSync(path, 'utf-8'))
  if (doc?.type !== 'doc' || !Array.isArray(doc.content)) throw new TypeError()
  return doc
}

/** Sprecher des Dokuments: Schlüssel («A») → gespeichertes Label («Person A»). */
function speakersOf(node: unknown, into = new Map<string, string>()): Map<string, string> {
  if (!node || typeof node !== 'object') return into
  const { type, attrs, content } = node as {
    type?: unknown
    attrs?: { speaker?: unknown; label?: unknown }
    content?: unknown
  }
  if (type === 'speakerLabel' && typeof attrs?.speaker === 'string' && attrs.label != null) {
    into.set(attrs.speaker, String(attrs.label))
  }
  if (Array.isArray(content)) for (const child of content) speakersOf(child, into)
  return into
}

/** Selbst benannte Rollen sind freie Eingaben und können Namen sein. */
function redactRole(name: string, redact: (text: string) => string): string {
  const [, role, number] = /^(.*) (\d+)$/s.exec(name) ?? [null, name, null]
  if (PRESET_ROLES.includes(role)) return name
  return number === null ? redact(role) : `${redact(role)} ${number}`
}

export class AiReadService {
  private repository: AiReadRepository
  private blocklist: BlocklistRepository
  private speakers: SessionSpeakerService

  constructor(db: Database.Database) {
    this.repository = new AiReadRepository(db)
    this.blocklist = new BlocklistRepository(db)
    this.speakers = new SessionSpeakerService(db)
  }

  /** Unverändert wie erfasst (#261 AK 3); null: nicht lesbar. */
  masterData(
    connectionId: string,
    publicId: string
  ): { diagnoses: string; medication: string } | null {
    return this.repository.masterData(connectionId, publicId)
  }

  /** null: nicht lesbar. `page` ausserhalb: items leer, pages stimmt. */
  entries(connectionId: string, publicId: string, page: number): AiEntryPage | null {
    const ids = this.repository.entryIds(connectionId, publicId)
    if (!ids) return null
    const blocklist = this.blocklist.findAll()
    const start = (page - 1) * ENTRIES_PER_PAGE
    return {
      total: ids.length,
      pages: Math.ceil(ids.length / ENTRIES_PER_PAGE),
      items: ids.slice(start, start + ENTRIES_PER_PAGE).flatMap((id) => {
        const row = this.repository.entry(connectionId, id)
        return row ? [this.listItem(row, blocklist)] : []
      })
    }
  }

  entry(connectionId: string, entryId: string): AiEntryView | null {
    const row = this.repository.entry(connectionId, entryId)
    return row ? this.view(connectionId, row, this.blocklist.findAll()) : null
  }

  /**
   * KI-Notizen zu einem Eintrag oder Patientendossier (#265). null: Ziel nicht
   * lesbar. Geschwärzt wird jeder Text mit allem, was die verknüpften Einträge
   * und die lesbaren Einträge verknüpfter Dossiers ersetzen: nie nur aus der
   * `entity_map`, Namensvarianten stehen allein im Dokument.
   */
  notes(
    connectionId: string,
    target: { entryId: string } | { publicId: string },
    page: number
  ): AiNotePage | null {
    let internal: AiNoteTarget
    if ('entryId' in target) {
      if (!this.repository.entry(connectionId, target.entryId)) return null
      internal = { sessionId: target.entryId }
    } else {
      const dossier = this.repository.dossier(connectionId, target.publicId)
      if (!dossier) return null
      internal = { dossierId: dossier.id }
    }
    const ids = this.repository.noteIds(connectionId, internal)
    const start = (page - 1) * NOTES_PER_PAGE
    const blocklist = this.blocklist.findAll()
    // Pro Aufruf: jeder Eintrag wird nur einmal gelesen
    const sources = new Map<string, ReturnType<AiReadService['source']>>()
    const redactors = new Map<string, Redactor>()

    const sourceOf = (id: string): ReturnType<AiReadService['source']> => {
      let source = sources.get(id)
      if (!source) {
        source = this.source(this.repository.entry(connectionId, id)!)
        sources.set(id, source)
      }
      return source
    }

    const redactorFor = (entryIds: string[]): Redactor => {
      const key = [...entryIds].sort().join()
      let redact = redactors.get(key)
      if (!redact) {
        const used = entryIds.map(sourceOf)
        redact = createRedactor({
          document: { content: used.map((source) => source.document) },
          // entityIds wie «person-1» wiederholen sich zwischen Einträgen
          entityMap: Object.fromEntries(
            used.flatMap((source, i) =>
              Object.entries(source.entityMap).map(([k, v]) => [`${i}:${k}`, v])
            )
          ),
          snapshots: used.flatMap((source) => source.snapshots),
          blocklist,
          numbered: false
        })
        redactors.set(key, redact)
      }
      return redact
    }

    const item = (noteId: string): AiNoteItem => {
      const note = this.repository.note(noteId)
      const entries = note.entryIds
        .flatMap((id) => {
          const row = this.repository.entry(connectionId, id)
          return row ? [headOf(row)] : []
        })
        .sort((a, b) => a.day.localeCompare(b.day))
      const head = { id: noteId, day: note.day, entries, publicIds: note.publicIds }
      try {
        const sourceIds = new Set(note.entryIds)
        for (const publicId of note.publicIds) {
          for (const id of this.repository.entryIds(connectionId, publicId) ?? []) {
            sourceIds.add(id)
          }
        }
        return { ...head, readable: true, text: redactorFor([...sourceIds])(note.text) }
      } catch (error) {
        console.error(`[AI] Notiz nicht lesbar: ${describeError(error)}`)
        return { ...head, readable: false }
      }
    }

    return {
      total: ids.length,
      pages: Math.ceil(ids.length / NOTES_PER_PAGE),
      items: ids.slice(start, start + NOTES_PER_PAGE).map(item)
    }
  }

  /** Grundlage einer Änderung (#263). null: nicht lesbar für diese Verbindung. */
  editable(connectionId: string, entryId: string): AiEditable | null {
    const row = this.repository.entry(connectionId, entryId)
    if (!row) return null
    const built = this.guarded(row, () => {
      const texts = this.texts(row, this.blocklist.findAll())
      return { readable: true as const, row, ...texts }
    })
    return built.readable ? built : { readable: false }
  }

  /**
   * Sucht Eintrag um Eintrag, neueste zuerst, ab `from`. Endet nach
   * HITS_PER_ANSWER Treffer-Einträgen, nach `budgetMs` oder am Schluss.
   */
  async scan(
    connectionId: string,
    query: { match: AiMatcher; publicId: string | null; from: string | null },
    budgetMs = SEARCH_BUDGET_MS
  ): Promise<AiSearchScan | 'dossier-not-found' | 'cursor-gone'> {
    const { match, publicId, from } = query
    const ids = this.repository.entryIds(connectionId, publicId)?.reverse()
    if (!ids) return 'dossier-not-found'
    let index = from === null ? 0 : ids.indexOf(from)
    if (index < 0) return 'cursor-gone'
    const scan: AiSearchScan = {
      match,
      publicId,
      hits: [],
      searched: [],
      unreadable: [],
      pending: []
    }
    const blocklist = this.blocklist.findAll()
    const started = performance.now()
    while (index < ids.length) {
      const id = ids[index++]
      const row = this.repository.entry(connectionId, id)
      if (row) {
        const view = this.view(connectionId, row, blocklist)
        if (!view.readable) scan.unreadable.push(id)
        else {
          scan.searched.push(id)
          if (findPlaces(view, match)) scan.hits.push(id)
        }
      }
      // Erst nach dem Eintrag prüfen: so kommt jeder Aufruf weiter
      if (
        index >= ids.length ||
        scan.hits.length >= HITS_PER_ANSWER ||
        performance.now() - started >= budgetMs
      ) {
        break
      }
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
    scan.pending = ids.slice(index)
    return scan
  }

  /** Synchron, direkt vor der Antwort. null: Dossier nicht mehr lesbar. */
  searchResult(connectionId: string, scan: AiSearchScan): AiSearchResult | null {
    const ids = this.repository.entryIds(connectionId, scan.publicId)
    if (!ids) return null
    const readable = new Set(ids)
    const still = (list: string[]): string[] => list.filter((id) => readable.has(id))
    const searched = new Set(still(scan.searched))
    const unreadable = new Set(still(scan.unreadable))
    const pending = still(scan.pending)
    const blocklist = this.blocklist.findAll()
    const hits: AiSearchResult['hits'] = []
    for (const id of still(scan.hits)) {
      const row = this.repository.entry(connectionId, id)
      if (!row) continue
      const view = this.view(connectionId, row, blocklist)
      if (!view.readable) {
        searched.delete(id)
        unreadable.add(id)
        continue
      }
      const places = findPlaces(view, scan.match)
      if (places) hits.push({ view, places })
    }
    return {
      total: ids.length,
      hits,
      searched: searched.size,
      unreadable: unreadable.size,
      pending: pending.length,
      // Verschwundene sind gekürzt: die Fortsetzung gehört sicher noch dazu
      next: pending[0] ?? null
    }
  }

  /** Nur die Zusammenfassung: die Liste braucht weder Transkript noch Sprecher. */
  private listItem(row: AiEntryRow, blocklist: BlocklistEntry[]): AiListItem {
    return this.guarded(row, (head) => {
      const { summary } = this.texts(row, blocklist)
      return { ...head, readable: true as const, summary }
    })
  }

  private view(connectionId: string, row: AiEntryRow, blocklist: BlocklistEntry[]): AiEntryView {
    return this.guarded(row, (head) => {
      const { document, redact, summary } = this.texts(row, blocklist)
      const transcript = redact(tiptapToText(document, TRANSCRIPT_TEXT))
      const speakers = [...speakersOf(document)].sort(([, a], [, b]) => a.localeCompare(b))
      const dossiers = this.repository.readableDossiers(connectionId, row.id).map((dossier) => {
        // Nur mit lesbarem Dossier: ohne Zuordnung fiele die Sicht auf ein anderes zurück
        const view = this.speakers.view(row.id, dossier.id)
        if (view.dossierId !== dossier.id) throw new Error('Sicht weicht ab')
        return {
          publicId: dossier.publicId,
          speakers: speakers.map(([key, label]) => ({
            label: redact(label),
            role: Object.hasOwn(view.speakers, key)
              ? redactRole(view.speakers[key].name, redact)
              : null
          }))
        }
      })
      return { ...head, readable: true as const, summary, transcript, dossiers }
    })
  }

  private guarded<T>(
    row: AiEntryRow,
    build: (head: EntryHead) => T
  ): T | (EntryHead & { readable: false }) {
    const head = headOf(row)
    try {
      return build(head)
    } catch (error) {
      // Nie error.message: JSON.parse zitiert Inhalt, fs nennt den Pfad
      console.error(`[AI] Eintrag nicht lesbar: ${describeError(error)}`)
      return { ...head, readable: false }
    }
  }

  /** Dokument und Schwärzung eines Eintrags samt geschwärzter Zusammenfassung. Nie der Titel. */
  private texts(row: AiEntryRow, blocklist: BlocklistEntry[]) {
    const source = this.source(row)
    const redact = createRedactor({ ...source, blocklist })
    return {
      document: source.document,
      redact,
      summary: (row.summary && redact(row.summary)) || null
    }
  }

  /** Was ein Eintrag zur Schwärzung beiträgt; wirft bei kaputten Daten. */
  private source(row: AiEntryRow) {
    return {
      document: readDocument(row.anonymizedPath),
      entityMap: parseObject(row.entityMapJson),
      snapshots: [parseObject(row.titleSnapshotJson), parseObject(row.summarySnapshotJson)]
    }
  }
}
