import type { TranscriptWord, TranscriptSegment } from '../../shared/types'

// Filler patterns per spec section 2.3 (Entscheidung #33: only "äh"/"ähm", real filler words stay)
const FILLER_PATTERNS = [
  /^[AaÄä]h+m?$/, // äh, ähm, ah, ahm
  /^[Uu]h+m?$/, // uh, uhm
  /^[Hh]m+$/, // hm, hmm
  /^[Mm]h+m?$/ // mhm, mh
]

function isFillerWord(word: string): boolean {
  const trimmed = word.replace(/[.,!?;:]+$/, '')
  return FILLER_PATTERNS.some((pattern) => pattern.test(trimmed))
}

export interface FillerRemovalOptions {
  /**
   * Satzzeichen eines entfernten Füllworts erhalten (crispasr hängt sie ans
   * Wort: «gut äh.», «Äh, ich»):
   * - Ein Satzende (. ! ?) wandert ans vorherige Wort; dort ersetzt es ein
   *   Komma, Semikolon oder einen Doppelpunkt. Trägt das Wort schon ein
   *   Satzende, bleibt es. Kommas und Auslassungspunkte des Füllworts fallen
   *   weg: sie grenzen den Einschub ab und gehörten nie zum Satz davor.
   * - Begann das Füllwort einen Satz (kein Wort davor oder das Wort davor
   *   endet mit . ! ?, nicht mit «...»/«…») oder beendete es einen, wird das
   *   nächste behaltene Wort gross geschrieben.
   * Ohne die Option werden Füllwörter samt Satzzeichen still entfernt
   * (whisper-cli, unverändert).
   */
  carryPunctuation?: boolean
}

const TRAILING_PUNCTUATION = /[.,!?;:…]+$/

/** Endet mit . ! ? als Satzende – Auslassungspunkte zählen nicht (Zögern). */
function endsSentence(text: string): boolean {
  return /[!?]$/.test(text) || (/\.$/.test(text) && !/\.\.$/.test(text))
}

/** Füllwort, auch mit angehängtem «…» (nur im carry-Modus, whisper bleibt). */
function isFillerWordCarry(word: string): boolean {
  return FILLER_PATTERNS.some((pattern) => pattern.test(word.replace(TRAILING_PUNCTUATION, '')))
}

export function removeFillerWords(
  words: TranscriptWord[],
  options: FillerRemovalOptions = {}
): TranscriptWord[] {
  if (!options.carryPunctuation) {
    return words.filter((w) => !isFillerWord(w.text))
  }

  const kept: TranscriptWord[] = []
  let capitalizeNext = false
  for (const word of words) {
    if (isFillerWordCarry(word.text)) {
      const prev = kept[kept.length - 1]
      if (prev === undefined || endsSentence(prev.text)) {
        capitalizeNext = true
        continue
      }
      const punctuation = TRAILING_PUNCTUATION.exec(word.text)?.[0] ?? ''
      if (endsSentence(punctuation)) {
        const prevPunct = TRAILING_PUNCTUATION.exec(prev.text)?.[0] ?? ''
        const base = /^[,;:]+$/.test(prevPunct) ? prev.text.slice(0, -prevPunct.length) : prev.text
        if (prevPunct === '' || /^[,;:]+$/.test(prevPunct)) {
          kept[kept.length - 1] = { ...prev, text: base + punctuation.slice(-1) }
        }
        // Endet der Satz mit dem Füllwort, beginnt danach ein neuer
        capitalizeNext = true
      }
      continue
    }
    if (capitalizeNext) {
      capitalizeNext = false
      kept.push({ ...word, text: capitalizeFirst(word.text) })
    } else {
      kept.push(word)
    }
  }
  return kept
}

/** Ersten Buchstaben gross schreiben, führende Zeichen wie „ « ( überspringen. */
function capitalizeFirst(text: string): string {
  const i = text.search(/\p{L}/u)
  if (i < 0) return text
  const first = text.charAt(i)
  const upper = first.toLocaleUpperCase('de-CH')
  return upper === first ? text : text.slice(0, i) + upper + text.slice(i + 1)
}

export function rebuildSegments(words: TranscriptWord[]): TranscriptSegment[] {
  if (words.length === 0) return []

  const segments: TranscriptSegment[] = []
  let currentWords: TranscriptWord[] = []

  for (const word of words) {
    currentWords.push(word)

    // Split on sentence-ending punctuation
    if (/[.!?]$/.test(word.text)) {
      segments.push({
        text: currentWords.map((w) => w.text).join(' '),
        start: currentWords[0].start,
        end: word.end
      })
      currentWords = []
    }
  }

  // Remaining words form a final segment
  if (currentWords.length > 0) {
    segments.push({
      text: currentWords.map((w) => w.text).join(' '),
      start: currentWords[0].start,
      end: currentWords[currentWords.length - 1].end
    })
  }

  return segments
}
