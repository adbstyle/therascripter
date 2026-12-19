import { describe, it, expect } from 'vitest'
import { parseCrispAsrOutput, MAX_UNTIMED_FRACTION, alignChars } from '../asr/crispasr-output'

type W = { text: string; offsets?: { from: number; to: number } }

const w = (text: string, from: number, to: number): W => ({ text, offsets: { from, to } })

function output(text: string, words?: W[], extra: Record<string, unknown> = {}): unknown {
  return {
    crispasr: { backend: 'cohere_v2', model: '/m.gguf', language: 'de' },
    transcription: [
      {
        timestamps: { from: '00:00:00,000', to: '00:00:10,000' },
        offsets: { from: 0, to: 10_000 },
        text,
        ...(words ? { words } : {}),
        tokens: [{ text: '▁x', p: 0.9, t0: -1, t1: -1, offsets: { from: -10, to: -10 } }],
        ...extra
      }
    ]
  }
}

describe('parseCrispAsrOutput', () => {
  it('liest Wörter in Sekunden, Satzzeichen bleiben am Wort', () => {
    const r = parseCrispAsrOutput(
      output('Monat verteilt. Janina', [
        w('Monat', 0, 340),
        w('verteilt.', 340, 800),
        w('Janina', 5600, 5970)
      ])
    )
    expect(r.untimed).toBeNull()
    expect(r.words).toEqual([
      { text: 'Monat', start: 0, end: 0.34 },
      { text: 'verteilt.', start: 0.34, end: 0.8 },
      { text: 'Janina', start: 5.6, end: 5.97 }
    ])
  })

  it('leerer Text ist gültige Stille (ohne words-Feld)', () => {
    expect(parseCrispAsrOutput(output(''))).toEqual({ words: [], untimed: null })
    expect(parseCrispAsrOutput(output('   ', []))).toEqual({ words: [], untimed: null })
  })

  it('kein Eintrag ist ein Fehler (nicht unterstützte Sprache, Exit 0)', () => {
    expect(() => parseCrispAsrOutput({ transcription: [] })).toThrow(/kein Ergebnis/)
  })

  it('mehr als ein Eintrag ist ein Fehler', () => {
    const one = (output('a', [w('a', 0, 10)]) as { transcription: unknown[] }).transcription[0]
    expect(() => parseCrispAsrOutput({ transcription: [one, one] })).toThrow(/2 statt einem/)
  })

  it('falsches Format ist ein Fehler ohne Inhalt in der Meldung', () => {
    expect(() => parseCrispAsrOutput({ transcription: [{ text: 42 }] })).toThrow(
      /unerwartetes Format/
    )
    expect(() => parseCrispAsrOutput(null)).toThrow(/unerwartetes Format/)
  })

  it('hängt ein Wort nur aus Satzzeichen ans Vorwort', () => {
    const r = parseCrispAsrOutput(
      output('Ja – gut', [w('Ja', 0, 200), w('–', 200, 250), w('gut', 300, 500)])
    )
    expect(r.words.map((x) => x.text)).toEqual(['Ja–', 'gut'])
    expect(r.untimed).toBeNull()
  })

  it('normalisiert zerlegte Umlaute (NFD) zu NFC und trimmt', () => {
    const nfd = 'Mädchen'
    const r = parseCrispAsrOutput(output(` ${nfd} `, [w(` ${nfd}`, 0, 400)]))
    expect(r.words).toEqual([{ text: 'Mädchen', start: 0, end: 0.4 }])
    expect(r.words[0].text).toBe('Mädchen'.normalize('NFC'))
  })

  it('lässt leere Wörter weg', () => {
    const r = parseCrispAsrOutput(
      output('a b', [w('a', 0, 100), w(' ', 100, 110), w('b', 120, 200)])
    )
    expect(r.words.map((x) => x.text)).toEqual(['a', 'b'])
  })

  it('verträgt Leerraum-Abweichungen zwischen Text und Wörtern', () => {
    const r = parseCrispAsrOutput(
      output('Banks & Sons', [w('Banks&', 0, 300), w('Sons', 300, 600)])
    )
    expect(r.untimed).toBeNull()
    expect(r.words.map((x) => x.text)).toEqual(['Banks&', 'Sons'])
    expect(r.words[0]).toMatchObject({ start: 0, end: 0.3 })
  })

  it('setzt fehlende Zeiten zwischen die Nachbarn und meldet sie ohne Inhalt', () => {
    const words: W[] = []
    for (let i = 0; i < 100; i++) words.push(w(`wort${i}`, i * 100, i * 100 + 80))
    words[50] = { text: 'wort50' } // ohne offsets
    const text = words.map((x) => x.text).join(' ')
    const r = parseCrispAsrOutput(output(text, words))
    expect(r.words).toHaveLength(100)
    expect(r.words[50].start).toBeCloseTo(4.98, 5) // Ende von wort49
    expect(r.words[50].end).toBeCloseTo(5.1, 5) // Anfang von wort51
    expect(r.untimed).toMatchObject({ untimedTokens: 1, untimedChars: 6 })
    expect(JSON.stringify(r.untimed)).not.toContain('wort')
  })

  it('wertet negative Offsets (-10 wie bei tokens) als fehlende Zeit', () => {
    const words = Array.from({ length: 60 }, (_, i) => w(`w${i}`, i * 100, i * 100 + 50))
    words[10] = w('w10', -10, -10)
    const r = parseCrispAsrOutput(output(words.map((x) => x.text).join(' '), words))
    expect(r.untimed?.untimedTokens).toBe(1)
    expect(r.words[10].start).toBeGreaterThanOrEqual(r.words[9].end)
  })

  it('nimmt Text ohne Wort als unzeitiert auf und scheitert über der Schwelle', () => {
    // Text hat Wörter, die in words[] fehlen
    const r = parseCrispAsrOutput(
      output(
        'eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn zwanzig einundzwanzig x',
        [
          ...'eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn zwanzig einundzwanzig'
            .split(' ')
            .map((t, i) => w(t, i * 100, i * 100 + 90))
        ]
      )
    )
    expect(r.words.at(-1)?.text).toBe('x')
    expect(r.untimed?.untimedTokens).toBe(1)

    expect(() => parseCrispAsrOutput(output('Hallo Welt', undefined))).toThrow(
      /fehlen die Wort-Zeiten für 100 %/
    )
    expect(MAX_UNTIMED_FRACTION).toBe(0.02)
  })

  it('Zeiten laufen nie rückwärts', () => {
    const r = parseCrispAsrOutput(
      output('a b c', [w('a', 0, 500), w('b', 300, 600), w('c', 700, 800)])
    )
    for (let i = 1; i < r.words.length; i++) {
      expect(r.words[i].start).toBeGreaterThanOrEqual(r.words[i - 1].start)
    }
  })

  it('liest die echte Form aus Phase 0 (Stille: nur tokens, kein words)', () => {
    const silence = {
      crispasr: { backend: 'cohere_v2', model: '/x.gguf', language: 'de' },
      transcription: [
        {
          timestamps: { from: '00:00:00,000', to: '00:01:00,000' },
          offsets: { from: 0, to: 60_000 },
          text: '',
          tokens: [{ text: '▁', p: 0.99, t0: -1, t1: -1, offsets: { from: -10, to: -10 } }]
        }
      ]
    }
    expect(parseCrispAsrOutput(silence).words).toEqual([])
  })

  // Review PR 3: früher sprang ein Stück an ein späteres gleiches Wort
  const seq = (n: number, from = 0): W[] =>
    Array.from({ length: n }, (_, i) =>
      w(`w${from + i}`, (from + i) * 1000, (from + i) * 1000 + 800)
    )

  it('teilt ein Wort, das der Text getrennt schreibt, statt zum nächsten «zu» zu springen', () => {
    const words = [
      ...seq(10),
      w('zuhause', 10_000, 10_800),
      ...seq(20, 11),
      w('zu', 31_000, 31_800)
    ]
    const text = [
      ...seq(10).map((x) => x.text),
      'zu',
      'Hause',
      ...seq(20, 11).map((x) => x.text),
      'zu'
    ].join(' ')
    const r = parseCrispAsrOutput(output(text, words))
    expect(r.untimed).toBeNull()
    const byText = (t: string, nth = 0) => r.words.filter((x) => x.text === t)[nth]
    expect(byText('zu').start).toBeCloseTo(10, 5)
    expect(byText('Hause').end).toBeCloseTo(10.8, 5)
    expect(byText('w11').start).toBeCloseTo(11, 5)
    expect(byText('zu', 1).start).toBeCloseTo(31, 5)
  })

  it('ein zusätzliches Stück im Text verschiebt die folgenden Wörter nicht', () => {
    const words = seq(45)
    const tokens = words.map((x) => x.text)
    tokens.splice(10, 0, 'w15')
    const r = parseCrispAsrOutput(output(tokens.join(' '), words))
    expect(r.words).toHaveLength(46)
    // Das Zusatzstück bleibt in seiner Umgebung, alle echten Wörter behalten ihre Zeit
    expect(r.words[10].start).toBeGreaterThanOrEqual(9)
    expect(r.words[10].end).toBeLessThanOrEqual(11)
    for (let i = 0; i < 45; i++) {
      const out = r.words[i < 10 ? i : i + 1]
      expect(out.text).toBe(`w${i}`)
      expect(out.end).toBeCloseTo(i + 0.8, 5)
    }
  })

  it('Text nur aus Satzzeichen ist Stille', () => {
    expect(parseCrispAsrOutput(output('…')).words).toEqual([])
    expect(parseCrispAsrOutput(output('.', [w('.', 0, 100)])).words).toEqual([])
  })
})

describe('alignChars', () => {
  function lcsLength(a: string, b: string): number {
    const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0))
    for (let i = 1; i <= a.length; i++)
      for (let j = 1; j <= b.length; j++)
        dp[i][j] =
          a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1])
    return dp[a.length][b.length]
  }

  it('liefert eine monotone, gültige und maximale Zuordnung', () => {
    let seed = 1
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return seed % n
    }
    for (let round = 0; round < 300; round++) {
      const a = Array.from({ length: rnd(30) }, () => 'abc'[rnd(3)]).join('')
      const b = Array.from({ length: rnd(30) }, () => 'abc'[rnd(3)]).join('')
      const m = alignChars(a, b, 100)!
      let last = -1
      let count = 0
      for (let i = 0; i < a.length; i++) {
        if (m[i] < 0) continue
        expect(m[i]).toBeGreaterThan(last)
        expect(b[m[i]]).toBe(a[i])
        last = m[i]
        count++
      }
      expect(count).toBe(lcsLength(a, b))
    }
  })

  it('gibt null zurück, wenn mehr Änderungen nötig wären', () => {
    expect(alignChars('aaaa', 'bbbb', 3)).toBeNull()
    expect(alignChars('', '', 0)).toEqual(new Int32Array(0))
  })
})
