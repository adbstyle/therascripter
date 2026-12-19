import { describe, it, expect } from 'vitest'
import { Decimator3, decimatedLength, DECIMATED_SAMPLE_RATE } from '../pcm-decimate'

const RATE = 48_000

function tone(freqHz: number, amplitude: number, seconds: number): Int16Array {
  const n = Math.round(seconds * RATE)
  const out = new Int16Array(n)
  for (let i = 0; i < n; i++)
    out[i] = Math.round(amplitude * Math.sin((2 * Math.PI * freqHz * i) / RATE))
  return out
}

function decimateAll(input: Int16Array): Int16Array {
  const d = new Decimator3()
  const a = d.push(input)
  const b = d.flush()
  const out = new Int16Array(a.length + b.length)
  out.set(a, 0)
  out.set(b, a.length)
  return out
}

// RMS ohne die Ränder (dort wirkt das Filter auf die Null-Fortsetzung)
function innerRms(samples: Int16Array): number {
  const margin = Math.floor(samples.length * 0.1)
  let sum = 0
  for (let i = margin; i < samples.length - margin; i++) sum += samples[i] * samples[i]
  return Math.sqrt(sum / (samples.length - 2 * margin))
}

function db(ratio: number): number {
  return 20 * Math.log10(ratio)
}

describe('Decimator3', () => {
  it('liefert ceil(N/3) Proben', () => {
    for (const n of [0, 1, 2, 3, 4, 299, 300, 301, 48_000]) {
      expect(decimateAll(new Int16Array(n)).length).toBe(decimatedLength(n))
    }
    expect(DECIMATED_SAMPLE_RATE).toBe(16_000)
  })

  it('lässt 1 kHz innert 0.1 dB durch', () => {
    const input = tone(1_000, 10_000, 1)
    const out = decimateAll(input)
    expect(Math.abs(db(innerRms(out) / innerRms(input)))).toBeLessThan(0.1)
  })

  it('dämpft 10 kHz um mindestens 80 dB (würde sonst auf 6 kHz gespiegelt)', () => {
    const input = tone(10_000, 30_000, 1)
    const out = decimateAll(input)
    expect(db(innerRms(out) / innerRms(input))).toBeLessThan(-80)
  })

  it('dämpft auch knapp über der Spiegelgrenze (9 kHz) um mindestens 80 dB', () => {
    const input = tone(9_000, 30_000, 1)
    const out = decimateAll(input)
    expect(db(innerRms(out) / innerRms(input))).toBeLessThan(-80)
  })

  it('verschiebt die Zeitachse nicht: Impuls bei Eingabe 3·m erscheint bei Ausgabe m', () => {
    const input = new Int16Array(3_000)
    input[1_500] = 30_000
    const out = decimateAll(input)
    let peak = 0
    for (let i = 1; i < out.length; i++) if (Math.abs(out[i]) > Math.abs(out[peak])) peak = i
    expect(peak).toBe(500)
  })

  it('ergibt bei beliebiger Stückelung Probe für Probe dasselbe wie ein Aufruf', () => {
    let seed = 12345
    const rand = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return seed / 0x7fffffff
    }
    const input = new Int16Array(20_011)
    for (let i = 0; i < input.length; i++) input[i] = Math.round((rand() * 2 - 1) * 20_000)
    const whole = decimateAll(input)

    const d = new Decimator3()
    const parts: Int16Array[] = []
    let pos = 0
    const sizes = [1, 2, 3, 137, 138, 275, 1, 4_096, 5]
    let s = 0
    while (pos < input.length) {
      const size = Math.min(sizes[s++ % sizes.length], input.length - pos)
      parts.push(d.push(input.subarray(pos, pos + size)))
      pos += size
    }
    parts.push(d.flush())
    const chunked = new Int16Array(parts.reduce((n, p) => n + p.length, 0))
    let off = 0
    for (const p of parts) {
      chunked.set(p, off)
      off += p.length
    }
    expect(chunked).toEqual(whole)
  })

  it('übersteuert nicht: Vollaussteuerung bleibt im Int16-Bereich', () => {
    const input = new Int16Array(3_000).fill(32_767)
    for (let i = 0; i < input.length; i += 2) input[i] = -32_768
    const out = decimateAll(input)
    for (const v of out) {
      expect(v).toBeGreaterThanOrEqual(-32_768)
      expect(v).toBeLessThanOrEqual(32_767)
    }
  })
})
