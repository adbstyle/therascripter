import type Database from 'better-sqlite3'
import { AiReadRepository, type AiWorkRow } from '../db/repositories/AiReadRepository'
import { LiteratureRepository } from '../db/repositories/LiteratureRepository'
import type {
  AiLiteratureSearcher,
  LiteratureHitRef,
  LiteratureSearchScope
} from '../search/LiteratureSearch'
import type { LiteratureReadability } from '../../shared/types/Literature'
import type { SemanticSearchStatus } from '../../shared/types/Search'
import { buildReadingText, readingOffset } from '../../shared/utils/literatureReading'
import { literatureReadability } from '../../shared/utils/literatureText'
import { ENTRY_PAGE_CHARS, pageAt, paginate } from './aiReadFormat'
import { describeError } from './describeError'

/**
 * Fachliteratur, wie eine KI-Anwendung sie lesen darf (#284): nur Werke, die mit
 * einem lesbaren Patientendossier oder dessen Einträgen verknüpft sind, im
 * Originalwortlaut ohne Schwärzung. Alles ausser `scan` ist synchron: zwischen
 * der Rechteprüfung und dem fertigen Text liegt nie ein `await`. `scan` wartet
 * auf die Suche und liefert nur Stellen; `searchResult` prüft alles neu.
 */

/** So lange darf ein Suchaufruf dauern, samt Warten auf den Entscheid. */
export const AI_SEARCH_WAIT_MS = 45_000
export const WORKS_PER_PAGE = 25
export const LITERATURE_HITS = 15
export const LITERATURE_HITS_PER_WORK = 3
export const LITERATURE_HITS_IN_WORK = 10
export const SECTION_MAX_CHARS = 2000

export type AiWorkText = LiteratureReadability | 'pending' | 'failed'

export interface AiWorkState {
  text: AiWorkText
  /** Ein neuer Text entsteht, der bisherige bleibt lesbar. */
  rebuilding: boolean
  searchPending: boolean
}

export interface AiWorkHead {
  id: string
  title: string
  author: string
  year: number | null
  words: number
  state: AiWorkState
}

export type AiWorkItem = AiWorkHead & {
  direct: boolean
  /** Lesbare Einträge des Dossiers, mit denen das Werk verknüpft ist. */
  entries: string[]
}

export interface AiWorkPage {
  total: number
  pages: number
  items: AiWorkItem[]
}

export type AiWorkRead =
  | {
      kind: 'text'
      head: AiWorkHead
      stand: string
      teil: number
      teile: number
      text: string
    }
  | { kind: 'not-found' }
  | { kind: 'no-text'; state: AiWorkState }
  | { kind: 'stale' }
  | { kind: 'no-such-part'; last: number }

/** `starting`: die Suche nach Bedeutung war nicht rechtzeitig bereit. */
export type AiSemanticStatus = SemanticSearchStatus | 'starting'

export interface AiLiteratureQuery {
  query: string
  publicId: string | null
  workId: string | null
}

/** Zwischenstand einer Suche: nur IDs und Positionen, nie Text. */
export interface AiLiteratureScan {
  publicId: string | null
  workId: string | null
  hits: LiteratureHitRef[]
  semantic: AiSemanticStatus
}

export interface AiLiteraturePlace {
  teil: number
  kind: 'exact' | 'semantic'
  text: string
}

export interface AiLiteratureResult {
  /** Werke, die durchsucht werden durften. */
  total: number
  works: (AiWorkHead & { stand: string; places: AiLiteraturePlace[] })[]
  /** Nicht oder nicht vollständig durchsuchte Werke. */
  incomplete: number
  semantic: AiSemanticStatus
}

interface Reading {
  text: string
  pages: string[]
  starts: ReturnType<typeof buildReadingText>['starts']
}

function headOf(row: AiWorkRow, searchPending: boolean): AiWorkHead {
  const readability = literatureReadability({ ...row, buildPending: row.building })
  const text: AiWorkText =
    row.textGen === 0 && row.buildError ? 'failed' : (readability ?? 'pending')
  return {
    id: row.id,
    title: row.title,
    author: row.author,
    year: row.year,
    words: row.wordCount,
    state: { text, rebuilding: row.textGen > 0 && row.building, searchPending }
  }
}

const hasText = (head: AiWorkHead): boolean =>
  head.state.text === 'full' || head.state.text === 'partial'

/** Höchstens `SECTION_MAX_CHARS` Zeichen, nie ein halbes Surrogatpaar. */
function cutSection(text: string, start: number, end: number): string {
  let stop = Math.min(end, start + SECTION_MAX_CHARS)
  if (/[\uD800-\uDBFF]/.test(text.charAt(stop - 1))) stop--
  let from = start
  if (/[\uDC00-\uDFFF]/.test(text.charAt(from))) from--
  const cut = text.slice(from, stop)
  return `${from > 0 ? '…' : ''}${cut}${stop < text.length ? '…' : ''}`
}

export class AiLiteratureService {
  private repository: AiReadRepository
  private literature: LiteratureRepository

  constructor(
    db: Database.Database,
    private searcher: () => AiLiteratureSearcher
  ) {
    this.repository = new AiReadRepository(db)
    this.literature = new LiteratureRepository(db)
  }

  /** null: Dossier nicht lesbar. `page` ausserhalb: items leer, pages stimmt. */
  works(connectionId: string, publicId: string, page: number): AiWorkPage | null {
    const dossier = this.repository.dossier(connectionId, publicId)
    if (!dossier) return null
    const ids = this.repository.workIds(connectionId, publicId) ?? []
    const start = (page - 1) * WORKS_PER_PAGE
    const shown = ids.slice(start, start + WORKS_PER_PAGE)
    const pending = this.searcher().incomplete(shown)
    const origins = this.repository.workOrigins(dossier.id, shown)
    return {
      total: ids.length,
      pages: Math.ceil(ids.length / WORKS_PER_PAGE),
      items: shown.flatMap((id) => {
        const row = this.repository.work(connectionId, id)
        if (!row) return []
        const own = origins.filter((origin) => origin.workId === id)
        return [
          {
            ...headOf(row, pending.has(id)),
            direct: own.some((origin) => origin.entryId === null),
            entries: [...new Set(own.flatMap((origin) => origin.entryId ?? []))]
          }
        ]
      })
    }
  }

  read(connectionId: string, workId: string, teil: number, stand: string | null): AiWorkRead {
    const row = this.repository.work(connectionId, workId)
    if (!row) return { kind: 'not-found' }
    const head = headOf(row, this.searcher().incomplete([workId]).has(workId))
    if (!hasText(head)) return { kind: 'no-text', state: head.state }
    const current = String(row.textGen)
    if (stand !== null && stand !== current) return { kind: 'stale' }
    const { pages } = this.reading(row)
    if (teil > pages.length) return { kind: 'no-such-part', last: pages.length }
    return { kind: 'text', head, stand: current, teil, teile: pages.length, text: pages[teil - 1] }
  }

  /**
   * Zuerst die genauen Begriffe, dann die Suche nach Bedeutung für die Zeit, die
   * bis `deadline` (`performance.now()`) bleibt. Kommt sie zu spät, gilt die
   * genaue Suche; das Modell lädt weiter.
   */
  async scan(
    connectionId: string,
    { query, publicId, workId }: AiLiteratureQuery,
    deadline: number
  ): Promise<AiLiteratureScan | 'dossier-not-found' | 'work-not-found'> {
    let workIds = this.repository.workIds(connectionId, publicId)
    if (!workIds) return 'dossier-not-found'
    if (workId !== null) {
      if (!workIds.includes(workId)) return 'work-not-found'
      workIds = [workId]
    }
    if (workIds.length === 0) return { publicId, workId, hits: [], semantic: 'complete' }
    const scope: LiteratureSearchScope = {
      workIds,
      perWork: workId === null ? LITERATURE_HITS_PER_WORK : LITERATURE_HITS_IN_WORK,
      limit: workId === null ? LITERATURE_HITS : LITERATURE_HITS_IN_WORK,
      threshold: null
    }
    const searcher = this.searcher()
    const exact = await searcher.exact(query, scope)
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), Math.max(0, deadline - performance.now()))
    })
    const complete = searcher.complete(query, scope).catch((error) => {
      console.error(`[AI] Suche in Fachliteratur fehlgeschlagen: ${describeError(error)}`)
      return { hits: exact, semantic: 'error' as const }
    })
    try {
      const answer = await Promise.race([complete, late])
      if (!answer) return { publicId, workId, hits: exact, semantic: 'starting' }
      // 'pending': noch nicht versucht, das Modell startet erst
      const semantic = answer.semantic === 'pending' ? 'starting' : answer.semantic
      return { publicId, workId, hits: answer.hits, semantic }
    } finally {
      clearTimeout(timer)
    }
  }

  /** Synchron, direkt vor der Antwort. */
  searchResult(
    connectionId: string,
    scan: AiLiteratureScan
  ): AiLiteratureResult | 'dossier-not-found' | 'work-not-found' {
    let allowed = this.repository.workIds(connectionId, scan.publicId)
    if (!allowed) return 'dossier-not-found'
    if (scan.workId !== null) {
      if (!allowed.includes(scan.workId)) return 'work-not-found'
      allowed = [scan.workId]
    }
    const pending = this.searcher().incomplete(allowed)
    const rows = new Map<string, AiWorkRow>()
    let incomplete = 0
    for (const id of allowed) {
      const row = this.repository.work(connectionId, id)
      if (!row) continue
      rows.set(id, row)
      if (headOf(row, false).state.text !== 'full' || pending.has(id)) incomplete++
    }
    const works = new Map<string, AiLiteratureResult['works'][number]>()
    const readings = new Map<string, Reading>()
    for (const hit of scan.hits) {
      const row = rows.get(hit.workId)
      const first = hit.passages[0]
      const last = hit.passages.at(-1)
      // Verschwunden oder seit der Suche neu erkannt: die Position gilt nicht mehr
      if (!row || !first || !last || hit.passages.some((p) => p.gen !== row.textGen)) continue
      let reading = readings.get(row.id)
      if (!reading) {
        reading = this.reading(row)
        readings.set(row.id, reading)
      }
      const start = readingOffset(reading.starts, first.part, first.start)
      const end = readingOffset(reading.starts, last.part, last.end)
      if (start === null || end === null || end <= start) continue
      let work = works.get(row.id)
      if (!work) {
        work = { ...headOf(row, pending.has(row.id)), stand: String(row.textGen), places: [] }
        works.set(row.id, work)
      }
      work.places.push({
        teil: pageAt(reading.pages, start),
        kind: hit.kind,
        text: cutSection(reading.text, start, end)
      })
    }
    return {
      total: allowed.length,
      works: [...works.values()],
      incomplete,
      semantic: scan.semantic
    }
  }

  /** Nur nach `repository.work`, im selben synchronen Ablauf. */
  private reading(row: AiWorkRow): Reading {
    const parts = this.literature.partsOf(row.id, row.textGen).map(({ ord, text, state }) => ({
      ord,
      text,
      missing: state === 'empty' || state === 'failed'
    }))
    const { text, starts } = buildReadingText(parts, row.format)
    return { text, starts, pages: paginate(text, ENTRY_PAGE_CHARS) }
  }
}
