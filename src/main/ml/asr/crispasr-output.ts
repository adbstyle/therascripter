import { z } from 'zod'
import type { TranscriptWord } from '../../../shared/types'

/**
 * Ausgabe von `crispasr -ojf` → Wörter in Sekunden.
 *
 * Form (gemessen an v0.8.60, Phase 0 V5): `transcription[]` hat für eine
 * Eingabedatei genau EINEN Eintrag über die ganze Datei, auch wenn das
 * Programm intern in 30–35-s-Stücke teilt. Der Eintrag trägt `text` und
 * `words[]` mit `offsets.from/to` in Millisekunden; Satzzeichen hängen am
 * Wort. `tokens[]` haben keine Zeiten und werden nie gelesen.
 *
 * Erfolg (Plan, Phase 0): Datei gültig und genau ein Eintrag. Ein Eintrag mit
 * leerem Text ist gültige Stille (dann fehlt `words`). Kein Eintrag ist ein
 * Fehler — so meldet das Programm z. B. eine nicht unterstützte Sprache, mit
 * Exit 0.
 *
 * `text` ist die Wahrheit für den Inhalt, `words[]` für die Zeiten. In 15'668
 * gemessenen Ausgaben war `text` immer gleich den verbundenen Wörtern (8 nur
 * im Leerraum verschieden). Weichen sie trotzdem ab, bekommen Textteile ohne
 * Wort Zeiten zwischen den Nachbarn; ab MAX_UNTIMED_FRACTION der Zeichen ist
 * das Ergebnis unbrauchbar (Sprecher-Zuordnung hängt an den Zeiten).
 */

const OffsetsSchema = z.object({ from: z.number(), to: z.number() })

const WordSchema = z.object({
  text: z.string(),
  offsets: OffsetsSchema.optional()
})

const EntrySchema = z.object({
  text: z.string(),
  offsets: OffsetsSchema.optional(),
  words: z.array(WordSchema).optional()
})

export const CrispAsrOutputSchema = z.object({
  transcription: z.array(EntrySchema)
})

export type CrispAsrOutput = z.infer<typeof CrispAsrOutputSchema>

/** Anteil der Zeichen ohne eigene Zeit, ab dem das Transkript als kaputt gilt. */
export const MAX_UNTIMED_FRACTION = 0.02

export class CrispAsrOutputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CrispAsrOutputError'
  }
}

/** Bericht ohne Inhalt (nie Wörter — Transkripte sind Patientendaten). */
export interface UntimedReport {
  untimedTokens: number
  untimedChars: number
  totalChars: number
  /** Zeitbereich (Sekunden, gestitchte Achse) der Stellen ohne eigene Zeit. */
  ranges: { start: number; end: number }[]
}

export interface ParsedCrispAsrOutput {
  words: TranscriptWord[]
  untimed: UntimedReport | null
}

const PUNCTUATION_ONLY = /^[^\p{L}\p{N}]+$/u

function cleanText(text: string): string {
  return text.normalize('NFC').trim()
}

// Vergleichsschlüssel: ohne Satzzeichen, Leerraum und Gross/klein
function compareKey(text: string): string {
  return text
    .normalize('NFC')
    .toLocaleLowerCase('de-CH')
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

function countChars(text: string): number {
  return text.replace(/\s+/g, '').length
}

/**
 * Höchstzahl Einfügungen/Löschungen beim Ausrichten abweichender Zeichen.
 * Darüber gilt die Ausgabe als unbrauchbar (alles ohne Zeit → Fehler über
 * MAX_UNTIMED_FRACTION). Speicher ~ D² × 4 Byte (2000 → 16 MB).
 */
const MAX_ALIGN_EDITS = 2000

/**
 * Myers-Diff (O((N+M)·D)) über zwei Zeichenfolgen. Liefert für jedes Zeichen
 * von `a` den Index des gleichen Zeichens in `b` oder -1; `null`, wenn mehr
 * als `maxD` Änderungen nötig wären.
 */
export function alignChars(a: string, b: string, maxD: number): Int32Array | null {
  const n = a.length
  const m = b.length
  const off = maxD + 1
  const v = new Int32Array(2 * maxD + 3)
  const trace: Int32Array[] = []
  for (let d = 0; d <= maxD; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])
          ? v[off + k + 1]
          : v[off + k - 1] + 1
      let y = x - k
      while (x < n && y < m && a.charCodeAt(x) === b.charCodeAt(y)) {
        x++
        y++
      }
      v[off + k] = x
      if (x >= n && y >= m) {
        trace.push(v.slice(off - d, off + d + 1))
        return backtrack(trace, n, m)
      }
    }
    trace.push(v.slice(off - d, off + d + 1))
  }
  return null
}

function backtrack(trace: Int32Array[], n: number, m: number): Int32Array {
  const match = new Int32Array(n).fill(-1)
  let x = n
  let y = m
  for (let d = trace.length - 1; d > 0; d--) {
    const prev = trace[d - 1] // k ∈ [-(d-1), d-1], Index k + d - 1
    const at = (k: number): number => prev[k + d - 1]
    const k = x - y
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1))
    const prevK = down ? k + 1 : k - 1
    const prevX = at(prevK)
    const startX = down ? prevX : prevX + 1
    while (x > startX && y > startX - k) {
      x--
      y--
      match[x] = y
    }
    x = prevX
    y = prevX - prevK
  }
  while (x > 0 && y > 0) {
    x--
    y--
    match[x] = y
  }
  return match
}

interface Draft {
  text: string
  start: number | null // Sekunden; null = keine eigene Zeit
  end: number | null
}

function timesOf(word: z.infer<typeof WordSchema>): { start: number; end: number } | null {
  const o = word.offsets
  if (!o || !Number.isFinite(o.from) || !Number.isFinite(o.to)) return null
  if (o.from < 0 || o.to < o.from) return null
  return { start: o.from / 1000, end: o.to / 1000 }
}

/**
 * Liest und prüft die JSON-Ausgabe. Wirft `CrispAsrOutputError` mit einer
 * Meldung ohne Transkript-Inhalt.
 */
export function parseCrispAsrOutput(raw: unknown): ParsedCrispAsrOutput {
  const parsed = CrispAsrOutputSchema.safeParse(raw)
  if (!parsed.success) {
    throw new CrispAsrOutputError('Die Ausgabe der Spracherkennung hat ein unerwartetes Format.')
  }
  const entries = parsed.data.transcription
  if (entries.length !== 1) {
    throw new CrispAsrOutputError(
      entries.length === 0
        ? 'Die Spracherkennung hat kein Ergebnis geliefert.'
        : `Die Spracherkennung hat ${entries.length} statt einem Ergebnis geliefert.`
    )
  }
  const entry = entries[0]
  const text = cleanText(entry.text)
  // Leer oder nur Satzzeichen («.», «…» auf Rauschen): Stille
  if (compareKey(text) === '') return { words: [], untimed: null }

  // 1. Wörter bereinigen: leere weg, Satzzeichen-Wörter ans Vorwort
  const timedWords: { text: string; key: string; start: number | null; end: number | null }[] = []
  for (const w of entry.words ?? []) {
    const t = cleanText(w.text)
    if (t === '') continue
    const times = timesOf(w)
    if (PUNCTUATION_ONLY.test(t)) {
      const prev = timedWords[timedWords.length - 1]
      if (prev) {
        prev.text += t
        continue
      }
      // Erstes Wort nur aus Satzzeichen (etwa ein öffnendes Anführungszeichen):
      // bleibt ein eigener Eintrag, wird unten mit dem nächsten zusammengeführt
    }
    timedWords.push({
      text: t,
      key: compareKey(t),
      start: times?.start ?? null,
      end: times?.end ?? null
    })
  }

  // 2. Text in Stücke (Leerraum) teilen und über die Zeichen den Wörtern
  //    zuordnen: Wort- und Textzerlegung dürfen abweichen («zuhause» gegen
  //    «zu Hause»), die Zeichen ohne Satzzeichen/Leerraum sind in der Regel
  //    dieselben. Weichen auch sie ab, richtet ein Diff die Zeichen aus;
  //    nie wird ein Stück an ein späteres gleiches Wort gesprungen.
  const tokens = text.split(/\s+/).filter((t) => t !== '')
  let wordStream = ''
  const wordOfChar: number[] = []
  const wordCharStart: number[] = []
  timedWords.forEach((w, wi) => {
    wordCharStart.push(wordStream.length)
    wordStream += w.key
    for (let c = 0; c < w.key.length; c++) wordOfChar.push(wi)
  })
  let tokenStream = ''
  const tokenKeys = tokens.map((t) => compareKey(t))
  const tokenCharStart: number[] = []
  for (const key of tokenKeys) {
    tokenCharStart.push(tokenStream.length)
    tokenStream += key
  }
  const match =
    tokenStream === wordStream
      ? null // gleich: Zeichen i ↔ Zeichen i
      : alignChars(tokenStream, wordStream, MAX_ALIGN_EDITS)

  /** Zeit eines Zeichens im Wortstrom, linear innerhalb seines Worts. */
  const charTimes = (j: number): { start: number; end: number } | null => {
    const w = timedWords[wordOfChar[j]]
    if (w.start === null || w.end === null) return null
    const len = w.key.length
    const p = j - wordCharStart[wordOfChar[j]]
    return {
      start: w.start + ((w.end - w.start) * p) / len,
      end: w.start + ((w.end - w.start) * (p + 1)) / len
    }
  }

  const drafts: Draft[] = []
  tokens.forEach((token, ti) => {
    const key = tokenKeys[ti]
    if (key === '') {
      // Nur Satzzeichen im Text: ans vorherige Stück, sonst ans nächste
      const prev = drafts[drafts.length - 1]
      if (prev) prev.text += token
      else drafts.push({ text: token, start: null, end: null })
      return
    }
    let start: number | null = null
    let end: number | null = null
    for (let c = 0; c < key.length; c++) {
      const i = tokenCharStart[ti] + c
      const j = match === null ? i : match[i]
      if (j < 0) continue
      const t = charTimes(j)
      if (!t) continue
      if (start === null) start = t.start
      end = t.end
    }
    const prevDraft = drafts[drafts.length - 1]
    // Ein führendes Satzzeichen-Stück ohne Zeit gehört zu diesem Wort
    if (prevDraft && prevDraft.start === null && compareKey(prevDraft.text) === '') {
      drafts.pop()
      drafts.push({ text: prevDraft.text + token, start, end })
    } else {
      drafts.push({ text: token, start, end })
    }
  })

  // 3. Stücke ohne Zeit zwischen die Nachbarn legen
  const totalChars = countChars(text)
  let untimedChars = 0
  let untimedTokens = 0
  const ranges: { start: number; end: number }[] = []
  const entryStart = entry.offsets && entry.offsets.from >= 0 ? entry.offsets.from / 1000 : 0
  const entryEnd =
    entry.offsets && entry.offsets.to >= entry.offsets.from ? entry.offsets.to / 1000 : null

  let i = 0
  while (i < drafts.length) {
    if (drafts[i].start !== null && drafts[i].end !== null) {
      i++
      continue
    }
    let j = i
    while (j < drafts.length && (drafts[j].start === null || drafts[j].end === null)) j++
    const left = i > 0 ? (drafts[i - 1].end as number) : entryStart
    const rightCandidate = j < drafts.length ? (drafts[j].start as number) : entryEnd
    const right = rightCandidate !== null && rightCandidate >= left ? rightCandidate : left
    const n = j - i
    const step = (right - left) / n
    for (let k = 0; k < n; k++) {
      const d = drafts[i + k]
      d.start = left + step * k
      d.end = left + step * (k + 1)
      untimedTokens++
      untimedChars += countChars(d.text)
    }
    ranges.push({ start: left, end: right })
    i = j
  }

  const untimed: UntimedReport | null =
    untimedTokens > 0 ? { untimedTokens, untimedChars, totalChars, ranges } : null

  if (untimed && untimedChars / Math.max(1, totalChars) > MAX_UNTIMED_FRACTION) {
    const percent = Math.round((untimedChars / Math.max(1, totalChars)) * 1000) / 10
    throw new CrispAsrOutputError(
      `Der Spracherkennung fehlen die Wort-Zeiten für ${percent} % des Texts.`
    )
  }

  // Zeiten dürfen nicht rückwärts laufen (Ausrichtung braucht sie aufsteigend)
  let floor = 0
  const words: TranscriptWord[] = drafts.map((d) => {
    const start = Math.max(d.start as number, floor)
    const end = Math.max(d.end as number, start)
    floor = start
    return { text: d.text, start, end }
  })

  return { words, untimed }
}
