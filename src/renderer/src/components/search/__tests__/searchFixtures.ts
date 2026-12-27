import type {
  LiteratureCoverage,
  LiteratureHit,
  LiteratureSearchResults,
  LiteratureWorkResult,
  SearchDocumentResult,
  SearchDossierResult,
  SearchHit,
  SearchQueryResult
} from '../../../../../shared/types/Search'

/** Testdaten der Suche (#209): Dossiers, Dokumente, Fundstellen. */

export const DOSSIER_HOFER_LUKAS: SearchDossierResult = {
  id: 'd-lukas',
  firstName: 'Lukas',
  lastName: 'Hofer',
  publicId: 'K7QF-2M9X',
  birthDate: '1978-02-03',
  entryCount: 6
}

export const DOSSIER_HOFER_LUKAS_2: SearchDossierResult = {
  id: 'd-lukas-2',
  firstName: 'Lukas',
  lastName: 'Hofer',
  publicId: 'F5GH-2JZM',
  birthDate: '1990-07-12',
  entryCount: 1
}

export function exactHit(overrides: Partial<SearchHit> = {}): SearchHit {
  return {
    field: 'body',
    kind: 'exact',
    label: { speaker: 'Person B', timestamp: '00:14:32' },
    snippet: {
      text: 'seit ich bei Brändli bin, liege ich oft wach',
      marks: [{ start: 13, end: 20 }],
      truncatedStart: true,
      truncatedEnd: true
    },
    focus: {
      kind: 'hit',
      paraFrom: 3,
      paraTo: 3,
      ranges: [{ p: 3, s: 13, e: 20 }],
      anchor: 'Brändli'
    },
    ...overrides
  }
}

export function semanticHit(overrides: Partial<SearchHit> = {}): SearchHit {
  return {
    field: 'body',
    kind: 'semantic',
    label: {},
    snippet: {
      text: 'Ein- und Durchschlafstörungen im Zusammenhang mit beruflicher Überlastung',
      marks: [],
      truncatedStart: false,
      truncatedEnd: true
    },
    focus: { kind: 'hit', paraFrom: 1, paraTo: 2, anchor: 'Ein- und Durchschlafstörungen' },
    ...overrides
  }
}

export function doc(
  sessionId: string,
  overrides: Partial<SearchDocumentResult> = {}
): SearchDocumentResult {
  return {
    id: sessionId,
    type: 'audio',
    title: `[PERSON 1] Sitzung ${sessionId}`,
    titlePlain: `Lukas Hofer Sitzung ${sessionId}`,
    sortDay: '2026-11-06',
    createdAt: '2026-11-06T14:40:00.000Z',
    dossiers: [DOSSIER_HOFER_LUKAS],
    hits: [exactHit()],
    ...overrides
  }
}

export function answer(
  requestId: number,
  overrides: Partial<SearchQueryResult> = {}
): SearchQueryResult {
  return {
    requestId,
    dossiers: [],
    results: [],
    truncated: false,
    semantic: 'complete',
    literature: null,
    ...overrides
  }
}

/** Promise, die der Test von aussen auflöst (zweite Stufe, überholte Antworten). */
export function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

export function literatureHit(overrides: Partial<LiteratureHit> = {}): LiteratureHit {
  return {
    field: 'body',
    kind: 'exact',
    snippet: {
      text: 'Die Exposition wirkt bei Angst',
      marks: [{ start: 4, end: 14 }],
      truncatedStart: true,
      truncatedEnd: true
    },
    focus: {
      passage: { gen: 1, part: 0, start: 0, end: 30 },
      marks: [{ start: 4, end: 14 }],
      snippet: 'Exposition wirkt bei Angst'
    },
    ...overrides
  }
}

export function makeLiteratureResult(
  id: string,
  overrides: Partial<LiteratureWorkResult> = {}
): LiteratureWorkResult {
  return {
    id,
    title: `Werk ${id}`,
    author: 'Muster',
    year: 2019,
    format: 'pdf',
    readability: 'full',
    hits: [literatureHit()],
    ...overrides
  }
}

export function literature(
  works: LiteratureWorkResult[],
  coverage: Partial<LiteratureCoverage> = {}
): LiteratureSearchResults {
  return {
    works,
    truncated: false,
    coverage: { total: works.length, pending: 0, unreadable: 0, partial: 0, ...coverage }
  }
}
