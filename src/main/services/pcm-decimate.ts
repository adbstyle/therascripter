/**
 * Dezimation 48 kHz → 16 kHz (Faktor 3) für 16-bit-PCM, blockweise.
 *
 * Wozu: crispasr liest die ganze Eingabe in ihrer Abtastrate in den Speicher
 * und rechnet erst danach auf 16 kHz um. Bei 48 kHz kostet das 1.4–1.5 GB pro
 * Stunde zusätzlich (Phase 0, V4) — auf 8-GB-Macs zu viel. Der Stitch liefert
 * deshalb für diese Laufzeit direkt 16 kHz.
 *
 * Filter: linearphasiger FIR-Tiefpass (Kaiser-gefenstertes sinc), 275 Taps,
 * Durchlass bis 7 kHz, Sperrbereich ab 8 kHz mit rund 90 dB Dämpfung. Alles
 * über 8 kHz würde beim Weglassen jeder dritten Probe in den Sprachbereich
 * gespiegelt. Das Filter ist zentriert: Ausgabeprobe m entspricht exakt
 * Eingabeprobe 3·m, die Zeitachse verschiebt sich also nicht (die StitchMap
 * rechnet in Sekunden und bleibt gültig).
 *
 * Der Decimator trägt seinen Zustand über Blockgrenzen: beliebig gestückelte
 * Eingabe ergibt Probe für Probe dasselbe wie ein einziger Aufruf.
 */

export const DECIMATION_FACTOR = 3
export const DECIMATED_SAMPLE_RATE = 16_000

const HALF_LENGTH = 137 // Taps = 2 · 137 + 1 = 275
const INPUT_RATE = 48_000
const CUTOFF_HZ = 7_500 // Mitte des Übergangs 7–8 kHz
const KAISER_BETA = 8.96 // ≈ 90 dB Sperrdämpfung

// Modifizierte Bessel-Funktion erster Art, Ordnung 0 (Reihe; konvergiert für
// die hier nötigen Argumente bis ≈ 9 nach < 40 Gliedern auf double-Genauigkeit).
function besselI0(x: number): number {
  let sum = 1
  let term = 1
  const q = (x / 2) * (x / 2)
  for (let k = 1; k < 200; k++) {
    term *= q / (k * k)
    sum += term
    if (term < sum * 1e-17) break
  }
  return sum
}

function designTaps(): Float64Array {
  // h[k] für k = 0..HALF_LENGTH (symmetrisch: h[-k] = h[k])
  const taps = new Float64Array(HALF_LENGTH + 1)
  const fc = CUTOFF_HZ / INPUT_RATE // normiert auf die Eingaberate
  const i0Beta = besselI0(KAISER_BETA)
  for (let k = 0; k <= HALF_LENGTH; k++) {
    const sinc = k === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * k) / (Math.PI * k)
    const r = k / HALF_LENGTH
    const window = besselI0(KAISER_BETA * Math.sqrt(1 - r * r)) / i0Beta
    taps[k] = sinc * window
  }
  // Gleichanteil exakt 1 (0 dB im Durchlass)
  let dc = taps[0]
  for (let k = 1; k <= HALF_LENGTH; k++) dc += 2 * taps[k]
  for (let k = 0; k <= HALF_LENGTH; k++) taps[k] /= dc
  return taps
}

const TAPS = designTaps()

/** Anzahl Ausgabeproben für `inputSamples` Eingabeproben (Ausgabe m ↔ Eingabe 3·m). */
export function decimatedLength(inputSamples: number): number {
  return Math.ceil(inputSamples / DECIMATION_FACTOR)
}

function clampToInt16(value: number): number {
  const rounded = Math.round(value)
  return rounded > 32767 ? 32767 : rounded < -32768 ? -32768 : rounded
}

export class Decimator3 {
  // Eingabe ab Index `bufferStart` (global gezählt). Vor dem ersten Aufruf
  // liegen HALF_LENGTH Nullen davor: x[n < 0] = 0.
  private buffer: Float64Array = new Float64Array(HALF_LENGTH)
  private bufferStart = -HALF_LENGTH
  private received = 0 // globale Anzahl Eingabeproben
  private nextOutput = 0 // nächstes Ausgabe-m
  private flushed = false

  /** Nimmt Eingabeproben entgegen und liefert jede Ausgabe, die schon feststeht. */
  push(samples: Int16Array): Int16Array {
    if (this.flushed) throw new Error('Decimator3: push nach flush')
    const merged = new Float64Array(this.buffer.length + samples.length)
    merged.set(this.buffer, 0)
    for (let i = 0; i < samples.length; i++) merged[this.buffer.length + i] = samples[i]
    this.buffer = merged
    this.received += samples.length
    // Ausgabe m braucht x[3m + HALF_LENGTH] — alles darüber ist noch unbekannt.
    const lastReady = Math.floor((this.received - 1 - HALF_LENGTH) / DECIMATION_FACTOR)
    return this.emitUpTo(lastReady)
  }

  /** Ende der Eingabe: x[n ≥ Ende] = 0, liefert die restlichen Ausgaben. */
  flush(): Int16Array {
    if (this.flushed) return new Int16Array(0)
    this.flushed = true
    const lastOutput = decimatedLength(this.received) - 1
    const pad = new Float64Array(this.buffer.length + HALF_LENGTH)
    pad.set(this.buffer, 0)
    this.buffer = pad
    return this.emitUpTo(lastOutput)
  }

  private emitUpTo(lastOutput: number): Int16Array {
    const count = lastOutput - this.nextOutput + 1
    if (count <= 0) return new Int16Array(0)
    const out = new Int16Array(count)
    const buf = this.buffer
    const taps = TAPS
    for (let j = 0; j < count; j++) {
      const center = (this.nextOutput + j) * DECIMATION_FACTOR - this.bufferStart
      let acc = taps[0] * buf[center]
      for (let k = 1; k <= HALF_LENGTH; k++) {
        acc += taps[k] * (buf[center - k] + buf[center + k])
      }
      out[j] = clampToInt16(acc)
    }
    this.nextOutput += count
    // Puffer kürzen: die nächste Ausgabe braucht ab x[3·next − HALF_LENGTH]
    const keepFrom = this.nextOutput * DECIMATION_FACTOR - HALF_LENGTH - this.bufferStart
    if (keepFrom > 0) {
      const drop = Math.min(keepFrom, this.buffer.length)
      this.buffer = this.buffer.slice(drop)
      this.bufferStart += drop
    }
    return out
  }
}
