/**
 * Exact search in the normalised blob of one work (#282): a section matches
 * when it contains every term as a substring, whatever their length. UTF-8 is
 * self-synchronising, so a byte match is a character match.
 */

export interface LiteratureScanHit {
  ord: number
  /** Occurrences per term, in the order of `terms`. */
  tf: number[]
}

export interface LiteratureScan {
  hits: LiteratureScanHit[]
  /** Sections containing each term; counted only when a section matches. */
  df: number[]
  /** Number of sections and their total length in bytes, for BM25. */
  count: number
  length: number
}

/** The section that contains byte `at`. */
function sectionAt(offsets: Uint32Array, at: number): number {
  let low = 0
  let high = offsets.length - 2
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (offsets[mid] <= at) low = mid
    else high = mid - 1
  }
  return low
}

function occurrences(text: Buffer, term: Buffer): number {
  let n = 0
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + term.length)) n++
  return n
}

function sectionsWith(norm: Buffer, offsets: Uint32Array, term: Buffer): number {
  let n = 0
  let at = norm.indexOf(term)
  while (at >= 0) {
    n++
    at = norm.indexOf(term, offsets[sectionAt(offsets, at) + 1])
  }
  return n
}

export function scanLiterature(
  norm: Buffer,
  offsets: Uint32Array,
  terms: Buffer[]
): LiteratureScan {
  const result: LiteratureScan = {
    hits: [],
    df: terms.map(() => 0),
    count: Math.max(0, offsets.length - 1),
    length: norm.length
  }
  if (result.count === 0 || terms.length === 0 || terms.some((t) => t.length === 0)) return result
  // The longest term stands in for the rarest one
  const anchor = terms.reduce((a, b) => (b.length > a.length ? b : a))
  let at = norm.indexOf(anchor)
  while (at >= 0) {
    const ord = sectionAt(offsets, at)
    const section = norm.subarray(offsets[ord], offsets[ord + 1])
    if (terms.every((term) => term === anchor || section.includes(term))) {
      result.hits.push({ ord, tf: terms.map((term) => occurrences(section, term)) })
    }
    at = norm.indexOf(anchor, offsets[ord + 1])
  }
  if (result.hits.length > 0) {
    result.df = terms.map((term) => sectionsWith(norm, offsets, term))
  }
  return result
}

const K1 = 1.2
const B = 0.75

/**
 * BM25 of one section over the works searched (`df`, `count`, `avgLength`),
 * negative as in SQLite: smaller is better.
 */
export function literatureBm25(
  tf: readonly number[],
  sectionLength: number,
  stats: { df: readonly number[]; count: number; avgLength: number }
): number {
  const norm = K1 * (1 - B + (B * sectionLength) / (stats.avgLength || 1))
  let score = 0
  tf.forEach((f, i) => {
    const idf = Math.log(1 + (stats.count - stats.df[i] + 0.5) / (stats.df[i] + 0.5))
    score += (idf * f * (K1 + 1)) / (f + norm)
  })
  return -score
}
