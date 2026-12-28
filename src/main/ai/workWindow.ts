import { countWords } from '../../shared/utils/literatureText'

/**
 * Text rund um eine Stelle eines Werks (#302 AK 3, NFR 2). Rein. Anschliessende
 * Fenster ergeben zusammen lückenlos den Text; gearbeitet wird nur nahe der
 * Stelle.
 */

export const PLACE_WORDS = 1000
export const PLACE_WORDS_BEFORE = 400
/** Grenze für Text ohne Leerzeichen. */
export const PLACE_CHARS = 12_000
const PLACE_CHARS_BEFORE = 4_800
/** Längere Zeichenfolgen ohne Leerraum gelten nicht als ein Wort und werden geteilt. */
const MAX_WORD_CHARS = 100

export type PlaceDirection = 'around' | 'before' | 'after'

export interface PlaceWindow {
  start: number
  /** Exklusiv. */
  end: number
}

const isSpace = (text: string, at: number): boolean => /\s/.test(text.charAt(at))

/**
 * Nächste Schnittstelle bei oder vor `at`: der Wortanfang, sonst `at` selbst,
 * nie zwischen den Hälften eines Surrogatpaars. Zweimal angewandt ändert sich
 * nichts, deshalb schliessen Fenster aneinander an.
 */
function snap(text: string, at: number): number {
  if (at <= 0 || at >= text.length) return Math.max(0, Math.min(at, text.length))
  let start = at
  while (start > 0 && !isSpace(text, start - 1) && at - start <= MAX_WORD_CHARS) start--
  let end = at
  while (end < text.length && !isSpace(text, end) && end - start <= MAX_WORD_CHARS) end++
  if (!isSpace(text, at) && end - start <= MAX_WORD_CHARS) return start
  return /[\uDC00-\uDFFF]/.test(text.charAt(at)) ? at - 1 : at
}

/** Ende von höchstens `words` Wörtern und `chars` Zeichen ab `start`. */
function forward(text: string, start: number, words: number, chars: number): number {
  let count = 0
  let inWord = false
  let at = start
  for (; at < text.length && at - start < chars; at++) {
    if (isSpace(text, at)) {
      inWord = false
      continue
    }
    if (inWord) continue
    if (count === words) return at
    count++
    inWord = true
  }
  if (at >= text.length) return text.length
  const cut = snap(text, at)
  return cut > start ? cut : at
}

/** Anfang von höchstens `words` Wörtern und `chars` Zeichen bis `end`. */
function backward(text: string, end: number, words: number, chars: number): number {
  if (words <= 0) return end
  const limit = Math.max(0, end - chars)
  let count = 0
  for (let at = end - 1; at >= limit; at--) {
    if (isSpace(text, at) || (at > 0 && !isSpace(text, at - 1))) continue
    if (++count === words) return at
  }
  if (limit === 0) return 0
  let cut = snap(text, limit)
  // Das angeschnittene Wort gehört ganz ins vorherige Fenster
  if (cut < limit) {
    cut = limit
    while (cut < end && !isSpace(text, cut)) cut++
    while (cut < end && isSpace(text, cut)) cut++
  }
  return cut < end ? cut : limit
}

/** `at` liegt in `0..text.length`. Leeres Fenster: in dieser Richtung steht nichts. */
export function placeWindow(text: string, at: number, direction: PlaceDirection): PlaceWindow {
  const place = snap(text, at)
  if (direction === 'before') {
    return { start: backward(text, place, PLACE_WORDS, PLACE_CHARS), end: place }
  }
  if (direction === 'after') {
    return { start: place, end: forward(text, place, PLACE_WORDS, PLACE_CHARS) }
  }
  let start = backward(text, place, PLACE_WORDS_BEFORE, PLACE_CHARS_BEFORE)
  const end = forward(
    text,
    place,
    PLACE_WORDS - countWords(text.slice(start, place)),
    PLACE_CHARS - (place - start)
  )
  // Was danach fehlt, geht an die Seite davor
  if (end === text.length) {
    start = backward(
      text,
      place,
      PLACE_WORDS - countWords(text.slice(place, end)),
      PLACE_CHARS - (end - place)
    )
  }
  return { start, end }
}
