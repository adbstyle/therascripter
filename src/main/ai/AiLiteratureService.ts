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
import {
  buildReadingText,
  readingOffset,
  type ReadingPart
} from '../../shared/utils/literatureReading'
import { countWords, literatureReadability } from '../../shared/utils/literatureText'
import { tocLine } from './aiLiteratureFormat'
import { ENTRY_PAGE_CHARS, paginate } from './aiReadFormat'
import { describeError } from './describeError'
import {
  buildChapters,
  chapterPath,
  chaptersAt,
  chaptersIn,
  chapterWords,
  LONG_WORK_WORDS,
  missingInChapter,
  missingWithin,
  type WorkChapter
} from './workChapters'
import { placeWindow, type PlaceDirection } from './workWindow'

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
/** Mehr Kapitelanfänge in einem Text werden nicht einzeln genannt. */
export const CHAPTER_STARTS_PER_PLACE = 10
/** Einträge je Seite; mit dem Kopf bleibt die Antwort unter 3'000 Wörtern (#302 NFR 1). */
export const TOC_PAGE_WORDS = 2300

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

/** Gründe, aus denen zu einem Werk nichts Gezieltes kommt. */
export type AiWorkRefusal =
  | { kind: 'not-found' }
  | { kind: 'no-text'; state: AiWorkState }
  | { kind: 'stale' }

export interface AiChapterRef {
  number: number
  /** Titel vom obersten Kapitel bis zu diesem. */
  path: string[]
}

export interface AiTocEntry {
  number: number
  level: number
  title: string
  words: number
  /** Teilen davon fehlt der erkannte Text. */
  incomplete: boolean
}

/** «Ab Stelle `at`» beginnt dieses Kapitel. */
export type AiChapterStart = AiChapterRef & { at: number }

export type AiWorkToc =
  | {
      kind: 'toc'
      head: AiWorkHead
      stand: string
      seite: number
      seiten: number
      chapters: AiTocEntry[]
      /** Wörter vor dem ersten Kapitel; nur auf Seite 1. */
      before: number
    }
  | AiWorkRefusal
  | { kind: 'no-chapters' }
  | { kind: 'chapters-pending' }
  | { kind: 'no-such-page'; last: number }

export type AiWorkSelection =
  /** `explicit`: das ganze Werk ist ausdrücklich verlangt. */
  | { kind: 'whole'; teil: number; explicit: boolean }
  | { kind: 'chapter'; number: number; teil: number }
  | { kind: 'place'; at: number; direction: PlaceDirection }

export type AiWorkRead =
  | {
      kind: 'text'
      head: AiWorkHead
      stand: string
      teil: number
      teile: number
      text: string
      /** Teile ohne erkannten Text in diesem Bereich. */
      missing: number
    }
  | {
      kind: 'chapter'
      head: AiWorkHead
      stand: string
      chapter: AiChapterRef
      teil: number
      teile: number
      text: string
      missing: number
    }
  | {
      kind: 'place'
      head: AiWorkHead
      stand: string
      /** Kapitel am Anfang des Texts. */
      chapters: AiChapterRef[]
      /** Der Text beginnt in keinem Kapitel eines Werks mit Verzeichnis. */
      outside: boolean
      /** Kapitel, die im Text beginnen. */
      starts: AiChapterStart[]
      /** Verlangte Stelle, wenn der Text nicht mit ihr beginnt oder endet. */
      at: number | null
      missing: number
      from: number
      to: number
      /** Ob davor bzw. danach noch Text steht. */
      before: boolean
      after: boolean
      text: string
    }
  | {
      kind: 'overview'
      head: AiWorkHead
      stand: string
      chapters: number
      /** Das Verzeichnis wird noch eingelesen. */
      pending: boolean
      teile: number
    }
  | AiWorkRefusal
  | { kind: 'no-such-part'; last: number }
  | { kind: 'no-chapters' }
  | { kind: 'chapters-pending' }
  | { kind: 'no-such-chapter'; last: number }
  | { kind: 'empty-chapter' }
  | { kind: 'no-such-place' }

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
  /** Beginn im Lesetext, für `literatur_lesen` mit `stelle`. */
  at: number
  chapters: AiChapterRef[]
  /** Die Stelle liegt in keinem Kapitel eines Werks mit Verzeichnis. */
  outside: boolean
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
  parts: ReadingPart[]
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

const noChapters = (row: AiWorkRow): { kind: 'no-chapters' | 'chapters-pending' } => ({
  kind: row.tocPending ? 'chapters-pending' : 'no-chapters'
})

const isOutside = (chapters: WorkChapter[], position: number): boolean =>
  chapters.length > 0 && chaptersAt(chapters, position).length === 0

const chapterRefs = (chapters: WorkChapter[], found: WorkChapter[]): AiChapterRef[] =>
  found.map((chapter) => ({ number: chapter.number, path: chapterPath(chapters, chapter) }))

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

  toc(connectionId: string, workId: string, seite: number, stand: string | null): AiWorkToc {
    const work = this.readable(connectionId, workId, stand)
    if ('kind' in work) return work
    const { row, head } = work
    const reading = this.reading(row)
    const chapters = this.chapters(row, reading)
    if (chapters.length === 0) return noChapters(row)
    const words = chapterWords(reading.text, chapters)
    const gaps = reading.parts.filter((part) => part.missing)
    const pages: AiTocEntry[][] = [[]]
    let used = 0
    let chars = 0
    for (const [i, { number, level, title }] of chapters.entries()) {
      const incomplete = missingInChapter(gaps, chapters[i]) > 0
      const entry = { number, level, title, words: words[i], incomplete }
      const line = tocLine(entry)
      const size = countWords(line)
      // Die Zeichengrenze greift bei Titeln ohne Leerzeichen
      const full = used + size > TOC_PAGE_WORDS || chars + line.length > ENTRY_PAGE_CHARS
      if (full && pages[pages.length - 1].length > 0) {
        pages.push([])
        used = 0
        chars = 0
      }
      chars += line.length
      pages[pages.length - 1].push(entry)
      used += size
    }
    if (seite > pages.length) return { kind: 'no-such-page', last: pages.length }
    const first = chapters.reduce((at, c) => Math.min(at, c.start), reading.text.length)
    return {
      kind: 'toc',
      head,
      stand: String(row.textGen),
      seite,
      seiten: pages.length,
      chapters: pages[seite - 1],
      before: seite === 1 ? countWords(reading.text.slice(0, first)) : 0
    }
  }

  read(
    connectionId: string,
    workId: string,
    selection: AiWorkSelection,
    stand: string | null
  ): AiWorkRead {
    const work = this.readable(connectionId, workId, stand)
    if ('kind' in work) return work
    const { row, head } = work
    const current = String(row.textGen)
    const reading = this.reading(row)

    if (selection.kind === 'whole') {
      const pages = paginate(reading.text, ENTRY_PAGE_CHARS)
      if (!selection.explicit && head.words > LONG_WORK_WORDS) {
        const chapters = this.literature.tocOf(row.id, row.textGen).length
        const pending = chapters === 0 && row.tocPending
        return { kind: 'overview', head, stand: current, chapters, pending, teile: pages.length }
      }
      const { teil } = selection
      if (teil > pages.length) return { kind: 'no-such-part', last: pages.length }
      const from = pages.slice(0, teil - 1).reduce((sum, page) => sum + page.length, 0)
      return {
        kind: 'text',
        head,
        stand: current,
        teil,
        teile: pages.length,
        text: pages[teil - 1],
        missing: missingWithin(reading.parts, reading, from, from + pages[teil - 1].length)
      }
    }

    const chapters = this.chapters(row, reading)
    if (selection.kind === 'chapter') {
      const { number, teil } = selection
      if (chapters.length === 0) return noChapters(row)
      const chapter = chapters[number - 1]
      if (!chapter) return { kind: 'no-such-chapter', last: chapters.length }
      const text = reading.text.slice(chapter.start, chapter.end).trimEnd()
      if (text === '') return { kind: 'empty-chapter' }
      const pages = paginate(text, ENTRY_PAGE_CHARS)
      if (teil > pages.length) return { kind: 'no-such-part', last: pages.length }
      return {
        kind: 'chapter',
        head,
        stand: current,
        chapter: { number, path: chapterPath(chapters, chapter) },
        teil,
        teile: pages.length,
        text: pages[teil - 1],
        missing: missingInChapter(reading.parts, chapter)
      }
    }

    const { at, direction } = selection
    if (at > reading.text.length) return { kind: 'no-such-place' }
    const { start, end } = placeWindow(reading.text, at, direction)
    if (start >= end) return { kind: 'no-such-place' }
    const inside = chapters
      .filter((c) => c.start > start && c.start < end && c.start < c.end)
      .sort((a, b) => a.start - b.start || a.number - b.number)
      .slice(0, CHAPTER_STARTS_PER_PLACE + 1)
    return {
      kind: 'place',
      head,
      stand: current,
      chapters: chapterRefs(chapters, chaptersAt(chapters, start)),
      outside: isOutside(chapters, start),
      starts: inside.map((chapter) => ({
        at: chapter.start,
        number: chapter.number,
        path: chapterPath(chapters, chapter)
      })),
      at: direction === 'around' && at !== start ? at : null,
      missing: missingWithin(reading.parts, reading, start, end),
      from: start,
      to: end,
      before: start > 0,
      after: end < reading.text.length,
      text: reading.text.slice(start, end)
    }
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
    const readings = new Map<string, Reading & { chapters: WorkChapter[] }>()
    for (const hit of scan.hits) {
      const row = rows.get(hit.workId)
      const first = hit.passages[0]
      const last = hit.passages.at(-1)
      // Verschwunden oder seit der Suche neu erkannt: die Position gilt nicht mehr
      if (!row || !first || !last || hit.passages.some((p) => p.gen !== row.textGen)) continue
      let reading = readings.get(row.id)
      if (!reading) {
        const built = this.reading(row)
        reading = { ...built, chapters: this.chapters(row, built) }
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
        at: start,
        chapters: chapterRefs(
          reading.chapters,
          chaptersIn(reading.chapters, start, Math.min(end, start + SECTION_MAX_CHARS))
        ),
        outside: isOutside(reading.chapters, start),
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

  /** Recht, Text und Stand; `head` und `row` gelten nur im selben synchronen Ablauf. */
  private readable(
    connectionId: string,
    workId: string,
    stand: string | null
  ): { row: AiWorkRow; head: AiWorkHead } | AiWorkRefusal {
    const row = this.repository.work(connectionId, workId)
    if (!row) return { kind: 'not-found' }
    const head = headOf(row, this.searcher().incomplete([workId]).has(workId))
    if (!hasText(head)) return { kind: 'no-text', state: head.state }
    if (stand !== null && stand !== String(row.textGen)) return { kind: 'stale' }
    return { row, head }
  }

  /** Nur nach `repository.work`, im selben synchronen Ablauf. */
  private reading(row: AiWorkRow): Reading {
    const parts = this.literature.partsOf(row.id, row.textGen).map(({ ord, text, state }) => ({
      ord,
      text,
      missing: state === 'empty' || state === 'failed'
    }))
    return { ...buildReadingText(parts, row.format), parts }
  }

  private chapters(row: AiWorkRow, reading: Reading): WorkChapter[] {
    const toc = this.literature.tocOf(row.id, row.textGen)
    return buildChapters(toc, reading.parts, reading, row.format)
  }
}
