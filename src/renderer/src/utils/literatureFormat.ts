import { LITERATURE_BUILD_ERRORS } from '../../../shared/literature-config'
import type {
  LiteratureFormat,
  LiteratureListItem,
  LiteratureProgress,
  LiteratureRef
} from '../../../shared/types/Literature'

/** Texts about a work (#278): units, byline and the status row. */

export type LiteratureUnitName = 'Seite' | 'Seiten' | 'Abschnitt' | 'Abschnitte'

/** A part of a PDF is a page, a part of an EPUB a section. */
export function unitName(format: LiteratureFormat, count: number): LiteratureUnitName {
  switch (format) {
    case 'pdf':
      return count === 1 ? 'Seite' : 'Seiten'
    case 'epub':
      return count === 1 ? 'Abschnitt' : 'Abschnitte'
    default: {
      const unknown: never = format
      throw new Error(`Unknown format: ${JSON.stringify(unknown)}`)
    }
  }
}

/** Dative, as after «von»: «von 500 Seiten», «von 12 Abschnitten». */
export function unitNameDative(format: LiteratureFormat, count: number): string {
  const name = unitName(format, count)
  return name === 'Abschnitte' ? 'Abschnitten' : name
}

/** «Autor · Jahr», one of them alone, or an empty string. */
export function bylineOf(ref: Pick<LiteratureRef, 'author' | 'year'>): string {
  return [ref.author, ref.year].filter(Boolean).join(' · ')
}

export interface WorkStatus {
  tone: 'progress' | 'waiting' | 'warning' | 'error' | 'ok'
  text: string
  /** Share done, 0 to 1; only while a step is running. */
  value?: number
}

const count = (value: number): string => value.toLocaleString('de-CH')

const WAITING: Record<'recording' | 'processing' | 'queue' | 'tool', string> = {
  recording: 'Wartet, bis die Aufnahme beendet ist',
  processing: 'Wartet, bis Sitzungen und PDF-Dokumente verarbeitet sind',
  queue: 'Wartet auf andere Werke',
  tool: 'Wartet: macOS blockiert die Texterkennung'
}

/** `progress`: the latest push for this work, newer than the counts of the list. */
export function workStatus(item: LiteratureListItem, progress?: LiteratureProgress): WorkStatus {
  const { processing } = item
  switch (processing.state) {
    case 'running': {
      const { phase, done, total } = progress ?? processing
      const label = phase === 'ocr' ? 'Text wird erkannt' : 'Text wird übernommen'
      if (total === 0) return { tone: 'progress', text: label }
      return {
        tone: 'progress',
        text: `${label} – ${count(done)} von ${count(total)} ${unitNameDative(item.format, total)}`,
        value: done / total
      }
    }
    case 'waiting':
      return { tone: 'waiting', text: WAITING[processing.waitingFor] }
    case 'failed':
      return {
        tone: 'error',
        text: `Verarbeitung gescheitert: ${LITERATURE_BUILD_ERRORS[processing.reason]}`
      }
    case 'ready':
      return readyStatus(item)
    default: {
      const unknown: never = processing
      throw new Error(`Unknown processing state: ${JSON.stringify(unknown)}`)
    }
  }
}

function readyStatus(item: LiteratureListItem): WorkStatus {
  if (item.readability === 'none') {
    const none = item.format === 'epub' ? 'kein Abschnitt' : 'keine Seite'
    return { tone: 'warning', text: `Nicht lesbar · ${none} enthält Text` }
  }
  if (item.readability === 'partial') {
    const missing = item.textlessCount + item.failedCount
    const unit = unitNameDative(item.format, item.partCount)
    return {
      tone: 'warning',
      text: `Teilweise lesbar · ${count(missing)} von ${count(item.partCount)} ${unit} ohne Text`
    }
  }
  const words = `${count(item.wordCount)} ${item.wordCount === 1 ? 'Wort' : 'Wörter'}`
  return {
    tone: 'ok',
    text: item.search === 'pending' ? `${words} · wird für die Suche aufbereitet` : words
  }
}
