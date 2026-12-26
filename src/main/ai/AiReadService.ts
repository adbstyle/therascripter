import type Database from 'better-sqlite3'
import { readFileSync } from 'fs'
import { AiReadRepository, type AiEntryRow } from '../db/repositories/AiReadRepository'
import { BlocklistRepository } from '../db/repositories/BlocklistRepository'
import { SessionSpeakerService } from '../services/SessionSpeakerService'
import type { SessionType } from '../../shared/types'
import type { BlocklistEntry } from '../../shared/types/NerTypes'
import { entryDateLabel } from '../../shared/utils/sessionMarkdown'
import { PRESET_ROLES } from '../../shared/utils/speakerRoles'
import { tiptapToText } from '../../shared/utils/tiptapToText'
import { createRedactor } from './aiRedaction'
import { describeError } from './describeError'
import { ENTRIES_PER_PAGE } from './aiReadFormat'

/**
 * Was eine KI-Anwendung lesen darf, fertig geschwärzt (#261). Alles hier ist
 * synchron: zwischen der Rechteprüfung und dem fertigen Text liegt nie ein
 * `await`, Entzug, Löschen und Lösen gewinnen deshalb immer. Gespeichert wird
 * nichts, später erfasste Begriffe der Sperrliste gelten sofort.
 */

interface EntryHead {
  id: string
  type: SessionType
  day: string
  dayIsImport: boolean
}

interface EntryTexts {
  readable: true
  title: string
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

export interface AiEntryPage {
  total: number
  pages: number
  items: AiListItem[]
}

/** NULL → leer; kaputt oder kein Objekt → wirft (der Eintrag wird verweigert). */
function parseObject(json: string | null): Record<string, unknown> {
  if (json === null) return {}
  const value: unknown = JSON.parse(json)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError()
  return value as Record<string, unknown>
}

function readDocument(path: string | null): { type: 'doc'; content: unknown[] } {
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

  /** Nur Titel und Zusammenfassung: die Liste braucht weder Transkript noch Sprecher. */
  private listItem(row: AiEntryRow, blocklist: BlocklistEntry[]): AiListItem {
    return this.guarded(row, (head) => {
      const { title, summary } = this.texts(row, blocklist)
      return { ...head, readable: true as const, title, summary }
    })
  }

  private view(connectionId: string, row: AiEntryRow, blocklist: BlocklistEntry[]): AiEntryView {
    return this.guarded(row, (head) => {
      const { document, redact, title, summary } = this.texts(row, blocklist)
      const transcript = redact(
        tiptapToText(document, {
          includeSpeakers: true,
          includeTimestamps: false,
          compact: true,
          hardBreak: '\n'
        })
      )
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
      return { ...head, readable: true as const, title, summary, transcript, dossiers }
    })
  }

  private guarded<T>(
    row: AiEntryRow,
    build: (head: EntryHead) => T
  ): T | (EntryHead & { readable: false }) {
    const head: EntryHead = {
      id: row.id,
      type: row.type,
      day: row.sortDay,
      dayIsImport: row.dayIsImport
    }
    try {
      return build(head)
    } catch (error) {
      // Nie error.message: JSON.parse zitiert Inhalt, fs nennt den Pfad
      console.error(`[AI] Eintrag nicht lesbar: ${describeError(error)}`)
      return { ...head, readable: false }
    }
  }

  /** Dokument und Schwärzung eines Eintrags samt geschwärztem Titel und Zusammenfassung. */
  private texts(row: AiEntryRow, blocklist: BlocklistEntry[]) {
    const document = readDocument(row.anonymizedPath)
    const redact = createRedactor({
      document,
      entityMap: parseObject(row.entityMapJson),
      snapshots: [parseObject(row.titleSnapshotJson), parseObject(row.summarySnapshotJson)],
      blocklist
    })
    // #261 PC 2 — der Dateiname eines PDFs geht nie hinaus
    const neutral = entryDateLabel(row.type, row.sortDay)
    const title =
      row.type === 'pdf' && !row.titleReplaced
        ? neutral
        : redact(row.title).replace(/\s+/g, ' ').trim() || neutral
    return { document, redact, title, summary: (row.summary && redact(row.summary)) || null }
  }
}
