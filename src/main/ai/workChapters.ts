import type { LiteratureFormat, LiteratureTocEntry } from '../../shared/types/Literature'
import type { ReadingPart, ReadingStart } from '../../shared/utils/literatureReading'
import { countWords } from '../../shared/utils/literatureText'

/**
 * Kapitel eines Werks als Bereiche im Lesetext (`buildReadingText`), für das
 * gezielte Lesen durch KI-Anwendungen (#302). Rein.
 */

/** Darüber kommt ohne Auswahl nur der Umfang (#302 PC 1). */
export const LONG_WORK_WORDS = 20_000

export interface WorkChapter {
  /** 1-basiert, Reihenfolge des Inhaltsverzeichnisses. */
  number: number
  level: number
  title: string
  /** Index des übergeordneten Eintrags. */
  parent: number | null
  /** Bereich im zusammengesetzten Text, samt Unterkapiteln. */
  start: number
  /** Exklusiv. */
  end: number
}

function paragraphStarts(text: string): number[] {
  const starts = [0]
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) starts.push(at + 1)
  return starts
}

/** Anfang des ersten Teils mit Text nach `ord`; `starts` ist nach `ord` sortiert. */
function nextStart(starts: readonly ReadingStart[], ord: number): number | null {
  let low = 0
  let high = starts.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (starts[middle].ord > ord) high = middle
    else low = middle + 1
  }
  return starts[low]?.at ?? null
}

export function buildChapters(
  toc: readonly LiteratureTocEntry[],
  parts: readonly ReadingPart[],
  reading: { text: string; starts: readonly ReadingStart[] },
  format: LiteratureFormat
): WorkChapter[] {
  const texts = new Map(parts.map((part) => [part.ord, part.text]))
  const byOrd = new Map(reading.starts.map((start) => [start.ord, start]))
  const paragraphs = new Map<number, number[]>()
  const positionOf = ({ part, para }: LiteratureTocEntry): number => {
    const start = byOrd.get(part)
    if (!start) return nextStart(reading.starts, part) ?? reading.text.length
    let offsets = paragraphs.get(part)
    if (!offsets) paragraphs.set(part, (offsets = paragraphStarts(texts.get(part) ?? '')))
    const offset = offsets[Math.min(Math.max(para, 0), offsets.length - 1)]
    return start.at + Math.min(offset, start.length)
  }
  // Ohne Text auf der Seite: Anfang des nächsten Teils mit Text
  const endOfPage = (ord: number): number => {
    const start = byOrd.get(ord)
    return start ? start.at + start.length : (nextStart(reading.starts, ord) ?? reading.text.length)
  }

  const positions = toc.map(positionOf)
  const open: number[] = []
  return toc.map(({ level, title, part, para }, index) => {
    while (open.length > 0 && toc[open[open.length - 1]].level >= level) open.pop()
    const parent = open.at(-1) ?? null
    open.push(index)
    let end = reading.text.length
    for (let next = index + 1; next < toc.length; next++) {
      const other = toc[next]
      if (other.level > level) continue
      // PDF: nur die Seite ist bekannt, sie gehört deshalb noch ganz dazu
      if (format === 'pdf') {
        if (other.part < part) continue
        end = endOfPage(other.part)
        break
      }
      // Am selben Ort stehende Überschriften beenden sich nicht gegenseitig
      if (other.part > part || (other.part === part && other.para > para)) {
        end = positions[next]
        break
      }
    }
    return { number: index + 1, level, title, parent, start: positions[index], end }
  })
}

/** Die tiefsten Kapitel an einer Stelle; mehrere sind möglich. */
export function chaptersAt(chapters: readonly WorkChapter[], position: number): WorkChapter[] {
  const containing = chapters.filter((c) => c.start <= position && position < c.end)
  const above = new Set<number>()
  for (const chapter of containing) {
    for (let at = chapter.parent; at !== null && !above.has(at); at = chapters[at].parent) {
      above.add(at)
    }
  }
  return containing.filter((chapter) => !above.has(chapter.number - 1))
}

/** Die tiefsten Kapitel aller Stellen eines Abschnitts: er kann über eine Grenze reichen. */
export function chaptersIn(
  chapters: readonly WorkChapter[],
  start: number,
  end: number
): WorkChapter[] {
  const inside = chapters.map((c) => c.start).filter((at) => at > start && at < end)
  const positions = [...new Set([start, ...inside])]
  const found = new Set(positions.flatMap((at) => chaptersAt(chapters, at)))
  return [...found].sort((a, b) => a.number - b.number)
}

/** Titel vom obersten Kapitel bis zu diesem. */
export function chapterPath(chapters: readonly WorkChapter[], chapter: WorkChapter): string[] {
  const path = [chapter.title]
  for (let at = chapter.parent; at !== null; at = chapters[at].parent) {
    path.unshift(chapters[at].title)
  }
  return path
}

/** Wörter je Kapitel; der Text wird nur einmal gezählt. */
export function chapterWords(text: string, chapters: readonly WorkChapter[]): number[] {
  const bounds = [...new Set(chapters.flatMap((c) => [c.start, c.end]))].sort((a, b) => a - b)
  const before = new Map<number, number>()
  let total = 0
  bounds.forEach((bound, i) => {
    if (i > 0) total += countWords(text.slice(bounds[i - 1], bound))
    before.set(bound, total)
  })
  return chapters.map((c) => before.get(c.end)! - before.get(c.start)!)
}
