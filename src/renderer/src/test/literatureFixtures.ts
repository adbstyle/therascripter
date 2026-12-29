import type {
  DossierLiteratureItem,
  LiteratureLinkedEntry,
  LiteratureListItem,
  LiteratureText
} from '../../../shared/types/Literature'

/** Fachliteratur with neutral values for renderer tests (Epic #193). */

export function makeWork(overrides: Partial<LiteratureListItem> = {}): LiteratureListItem {
  return {
    id: 'w1',
    title: 'Grundlagen der Gesprächsführung',
    author: 'Muster',
    year: 2019,
    format: 'pdf',
    createdAt: '2026-11-01T10:00:00.000Z',
    processing: { state: 'ready' },
    readability: 'full',
    search: 'ready',
    textGen: 1,
    partCount: 12,
    textlessCount: 0,
    failedCount: 0,
    wordCount: 4200,
    hasToc: false,
    dossiers: [],
    entries: [],
    dossierIds: [],
    ...overrides
  }
}

export function makeLinkedEntry(
  overrides: Partial<LiteratureLinkedEntry> = {}
): LiteratureLinkedEntry {
  return {
    id: 'e1',
    type: 'audio',
    status: 'review',
    title: 'Erstgespräch',
    titlePlain: 'Erstgespräch',
    sortDay: '2026-11-10',
    ...overrides
  }
}

export function makeDossierWork(
  overrides: Partial<DossierLiteratureItem> = {}
): DossierLiteratureItem {
  return { ...makeWork(), direct: true, via: [], ...overrides }
}

/** One part per string; a part without text counts as missing. */
export function makeLiteratureText(
  texts: string[],
  overrides: Partial<LiteratureText> = {}
): LiteratureText {
  return {
    gen: 1,
    parts: texts.map((text, ord) => ({ ord, text, missing: text === '' })),
    toc: [],
    ...overrides
  }
}
