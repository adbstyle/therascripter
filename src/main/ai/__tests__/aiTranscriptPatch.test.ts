// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { createRedactor, type Redactor } from '../aiRedaction'
import { patchTranscript, TRANSCRIPT_TEXT, type Correction } from '../aiTranscriptPatch'
import { tiptapToText } from '../../../shared/utils/tiptapToText'
import type { BlocklistEntry } from '../../../shared/types/NerTypes'
import type { TipTapDocument } from '../../../shared/types/TipTapDocument'

const t = (value: string, marks?: unknown[]): unknown => ({
  type: 'text',
  text: value,
  ...(marks && { marks })
})
const speaker = (key: string): unknown => ({
  type: 'speakerLabel',
  attrs: { speaker: key, label: `Person ${key}` }
})
const chip = (original: string, number: number): unknown => ({
  type: 'placeholderChip',
  attrs: { entityId: `p${number}`, type: 'PERSON', number, original }
})
const time = { type: 'timestamp', attrs: { time: 1, formatted: '00:00:01' } }
const br = { type: 'hardBreak' }
const p = (...content: unknown[]): unknown => ({ type: 'paragraph', content })
const doc = (...content: unknown[]): TipTapDocument => ({ type: 'doc', content }) as TipTapDocument

const redactorFor = (document: TipTapDocument, ...terms: string[]): Redactor =>
  createRedactor({
    document,
    entityMap: {},
    snapshots: [],
    blocklist: terms.map((term) => ({ term, placeholderType: 'PERSON' }) as BlocklistEntry)
  })

const base = doc(
  p(speaker('A'), t(' '), time, t(' Ich war bei '), chip('Anna', 1), t(' und sagte nichts.')),
  p(),
  p(speaker('B'), t(' Das war [unverständlich] gestern.'), br, t('Und dann ging ich.'))
)

const patch = (
  alt: string | Correction[],
  neu = '',
  document = base,
  redact = redactorFor(document)
): ReturnType<typeof patchTranscript> =>
  patchTranscript(document, redact, Array.isArray(alt) ? alt : [{ alt, neu }])

const read = (document: TipTapDocument, redact = redactorFor(document)): string =>
  redact(tiptapToText(document, TRANSCRIPT_TEXT))

const patched = (result: ReturnType<typeof patchTranscript>): TipTapDocument => {
  if (!result.ok) throw new Error(result.problem)
  return result.document
}

/** Alles ausser Textknoten: Chips samt `original`, Sprecher, Zeitmarken, Umbrüche. */
const fixedNodes = (document: TipTapDocument): unknown[] =>
  document.content.map((paragraph) =>
    (paragraph.content ?? []).filter((node) => node.type !== 'text')
  )

describe('patchTranscript: Erhalt', () => {
  it('ändert nur Zeichen in Textknoten', () => {
    const before = JSON.stringify(base)
    const result = patch([
      { alt: 'sagte nichts', neu: 'schwieg' },
      { alt: '[unverständlich]', neu: 'schön' },
      { alt: 'ging ich', neu: 'ging er' }
    ])
    expect(result).toMatchObject({ ok: true, changed: 3 })
    const after = patched(result)
    expect(read(after)).toBe(
      '[Person A]:  Ich war bei [PERSON 1] und schwieg.\n[Person B]: Das war schön gestern.\nUnd dann ging er.'
    )
    expect(fixedNodes(after)).toEqual(fixedNodes(base))
    expect(after.content[1]).toEqual(base.content[1])
    expect(JSON.stringify(base)).toBe(before)
  })

  it('fügt direkt nach einem Chip ein und lässt keine leeren Textknoten', () => {
    const document = doc(p(speaker('A'), t(' Hallo '), chip('Anna', 1), t('!'), br, t('Gut')))
    const inserted = patched(patch('[PERSON 1]!', '[PERSON 1], du!', document))
    expect(read(inserted)).toBe('[Person A]: Hallo [PERSON 1], du!\nGut')

    const removed = patched(patch('[PERSON 1]!', '[PERSON 1]', document))
    expect(removed.content[0].content.map((node) => node.type)).toEqual([
      'speakerLabel',
      'text',
      'placeholderChip',
      'hardBreak',
      'text'
    ])

    const lone = doc(p(chip('Anna', 1), br, t('x')))
    const added = patched(patch('[PERSON 1]\nx', '[PERSON 1].\nx', lone))
    expect(added.content[0].content.map((node) => node.type)).toEqual([
      'placeholderChip',
      'text',
      'hardBreak',
      'text'
    ])
  })

  it('übernimmt bei mehreren Auszeichnungen die erste und lässt Nachbarn', () => {
    const bold = [{ type: 'bold' }]
    const document = doc(p(t('ein '), t('sehr', bold), t(' gutes Haus')))
    const after = patched(patch('sehr gutes', 'schönes', document))
    expect(after.content[0].content).toEqual([t('ein '), t('schön', bold), t('es Haus')])
  })

  it('PDF-Absatz mit Umbrüchen im Textknoten', () => {
    const document = doc(p(t('Erste Zeile\nzweite Zeille')))
    const after = patched(patch('Zeille', 'Zeile', document))
    expect(after.content[0].content).toEqual([t('Erste Zeile\nzweite Zeile')])
  })

  it('lässt geschwärzten Klartext neben einer Korrektur unverändert', () => {
    const document = doc(p(t('Gestern kam Berta vorbei.')))
    const redact = redactorFor(document, 'Berta')
    const after = patched(patch('kam [PERSON] vorbei', 'war [PERSON] hier', document, redact))
    expect(after.content[0].content).toEqual([t('Gestern war Berta hier.')])
  })

  it('keine Änderung: Dokument unberührt', () => {
    const result = patch('sagte nichts', 'sagte nichts')
    expect(result).toEqual({ ok: true, changed: 0, document: base })
  })

  it('Ligatur in der Quelle: beide Zeichen gehören zusammen', () => {
    const document = doc(p(t('Die Pﬂege war gut.')))
    const after = patched(patch('Pflege', 'Pfege', document))
    expect(after.content[0].content).toEqual([t('Die Pfege war gut.')])
  })
})

describe('patchTranscript: Ablehnungen', () => {
  const problem = (alt: string, neu: string, document = base): unknown => {
    const result = patch(alt, neu, document)
    return result.ok ? 'ok' : result.problem
  }

  it.each([
    ['Zeile entfernt', 'gestern.\nUnd', 'gestern. Und'],
    ['Zeile neu', 'sagte nichts', 'sagte\nnichts'],
    ['Sprecher entfernt', '[Person B]: Das', 'Das'],
    ['Sprecher geändert', '[Person B]:', '[Person A]:'],
    ['Sprecher neu', 'nichts.', 'nichts. [Person C]:'],
    ['Platzhalter entfernt', 'bei [PERSON 1] und', 'bei und'],
    ['Platzhalter geändert', '[PERSON 1]', '[PERSON 2]'],
    ['Platzhalter in anderer Schreibweise', '[PERSON 1]', '[Person 1]'],
    ['Platzhalter neu', 'nichts', '[ORT]'],
    ['Sprecher und Platzhalter vertauscht', '[Person B]: Das', 'Das [Person B]:'],
    ['Zeitmarke neu', 'nichts', '[00:12]'],
    ['Zeile geleert', 'Und dann ging ich.', ''],
    ['Text vor dem Sprecher', '[Person B]:', 'So [Person B]:'],
    ['Platzhalter an der Nahtstelle', 'unverständlich', 'ORT']
  ])('%s', (_name, alt, neu) => {
    expect(problem(alt, neu)).toBe('structure')
  })

  it('leere Zeile nicht füllen', () => {
    const document = doc(p(speaker('A'), t(' ')), p(t('Text')))
    expect(problem('[Person A]:\nText', '[Person A]: neu\nText', document)).toBe('structure')
  })

  it('nicht gefunden, mehrdeutig (auch überlappend), überschneidend', () => {
    expect(problem('gibt es nicht', 'x')).toBe('text-not-found')
    expect(problem('war', 'x')).toBe('ambiguous')
    expect(problem('aa', 'b', doc(p(t('aaa'))))).toBe('ambiguous')
    expect(
      patch([
        { alt: 'sagte nichts', neu: 'schwieg' },
        { alt: 'nichts.', neu: 'etwas.' }
      ])
    ).toEqual({ ok: false, problem: 'overlap', index: 1 })
  })

  it('eine schlechte unter guten Korrekturen lehnt alles ab', () => {
    expect(
      patch([
        { alt: 'sagte nichts', neu: 'schwieg' },
        { alt: 'fehlt', neu: 'x' }
      ])
    ).toEqual({ ok: false, problem: 'text-not-found', index: 1 })
  })

  it('geschwärzte Stellen sind gesperrt', () => {
    // «[PERSON]» ist kein Textknoten-Inhalt: ein Teil davon lässt sich nicht ändern
    const document = doc(p(t('Gestern kam Berta vorbei.')))
    const redact = redactorFor(document, 'Berta')
    expect(patch('PERSON] vor', 'PERSO] vor', document, redact)).toMatchObject({ ok: false })
    expect(patch('[PERSON] vor', '[PERSON]s vor', document, redact)).toMatchObject({ ok: true })
  })

  it('ein angeklebtes Zeichen gäbe den Namen frei: abgelehnt, Genitiv geht', () => {
    const document = doc(p(t('Gestern kam Berta vorbei.')))
    const redact = redactorFor(document, 'Berta')
    expect(patch('[PERSON] vor', '[PERSON]s vor', document, redact)).toMatchObject({ ok: true })
    expect(patch('kam [PERSON]', 'kam x[PERSON]', document, redact)).toEqual({
      ok: false,
      problem: 'protected',
      index: null
    })
  })

  it('Chip-Inneres und Sprecher-Inneres bleiben', () => {
    expect(problem('ERSON 1', 'ERSON 2')).not.toBe('ok')
    expect(problem('erson B', 'erson C')).not.toBe('ok')
  })

  it('unerwartete Struktur: nicht änderbar, ohne Inhalt im Log', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const nested = doc({ type: 'bulletList', content: [p(t('a'))] })
    expect(problem('a', 'b', nested)).toBe('not-editable')
    spy.mockRestore()
  })
})

describe('patchTranscript: Zufallsprobe', () => {
  it('nach jeder Annahme sind Chips und geschwärzte Wortlaute gleich', () => {
    let seed = 4711
    const random = (n: number): number => {
      seed = (seed * 48271) % 2147483647
      return seed % n
    }
    const words = ['gut', 'Berta', 'Haus', 'ﬁn', 'e\u0301', 'so', '[x]', '.', ' ', ' ', '\u00AD']
    const sentence = (): string =>
      Array.from({ length: 1 + random(6) }, () => words[random(words.length)]).join('')
    let accepted = 0

    for (let run = 0; run < 2000; run++) {
      const document = doc(
        p(speaker('A'), t(` ${sentence()} `), chip('Anna', 1), t(` ${sentence()}`)),
        p(t(sentence() || 'x'), br, t(sentence() || 'y'))
      )
      const redact = redactorFor(document, 'Berta')
      const text = read(document, redact)
      const from = random(text.length)
      const alt = text.slice(from, from + 1 + random(12))
      const cut = random(alt.length + 1)
      // Was die KI selbst schreibt, zählt nicht: ohne den Namen
      const added = sentence().replaceAll('Berta', 'x')
      const neu = alt.slice(0, cut) + added + alt.slice(cut + random(4))
      const result = patchTranscript(document, redact, [{ alt, neu }])
      if (!result.ok) {
        expect(result.problem).not.toBe('not-editable')
        continue
      }
      accepted++
      expect(fixedNodes(result.document)).toEqual(fixedNodes(document))
      // Geschwärzte Namen verschwinden nie
      const hidden = text.split('[PERSON]').length - 1
      const stored = tiptapToText(result.document, TRANSCRIPT_TEXT)
      expect(stored.split('Berta').length - 1).toBeGreaterThanOrEqual(hidden)
      // Kein Name wird durch die Änderung neu lesbar
      expect(read(result.document, redact).split('Berta').length).toBeLessThanOrEqual(
        text.split('Berta').length
      )
      const nodes = result.document.content.flatMap((paragraph) => paragraph.content ?? [])
      expect(nodes.every((node) => node.type !== 'text' || node.text !== '')).toBe(true)
    }
    expect(accepted).toBeGreaterThan(200)
  })
})

describe('patchTranscript: nie vertauschen, wer gemeint ist', () => {
  const mixed = doc(
    p(speaker('A'), t(' Anna schlegt Berta. Anna weinte.')),
    p(speaker('B'), t(' Ja, ja.'))
  )
  const redact = redactorFor(mixed, 'Anna', 'Berta')
  const run = (alt: string, neu: string): ReturnType<typeof patchTranscript> =>
    patch(alt, neu, mixed, redact)

  it.each([
    ['Passiv', '[PERSON] schlegt [PERSON].', '[PERSON] wird von [PERSON] geschlagen.'],
    ['nur ein Wort dazwischen', 'schlegt', 'fürchtet sich vor'],
    ['Satz geteilt', 'schlegt [PERSON].', 'schlegt. [PERSON].']
  ])('%s: ein Satz mit zwei Personen bleibt', (_name, alt, neu) => {
    expect(run(alt, neu)).toEqual({ ok: false, problem: 'placeholder', index: null })
  })

  it.each([
    ['anderer Satz derselben Zeile', 'weinte', 'lachte'],
    ['andere Zeile', 'Ja, ja.', 'Nein.']
  ])('%s: wird korrigiert', (_name, alt, neu) => {
    expect(run(alt, neu)).toMatchObject({ ok: true, changed: 1 })
  })

  it('derselbe Wortlaut hinter allen: der Satz darf sich ändern', () => {
    const same = doc(p(t('Anna schlegt Anna.')))
    expect(patch('schlegt', 'schlägt', same, redactorFor(same, 'Anna'))).toMatchObject({ ok: true })
  })
})

describe('patchTranscript: Personen über Satz- und Zeilengrenzen', () => {
  const attempt = (
    stored: string,
    ...corrections: Correction[]
  ): ReturnType<typeof patchTranscript> => {
    const document = doc(p(t(stored)))
    return patch(corrections, '', document, redactorFor(document, 'Anna', 'Berta'))
  }
  const refused = { ok: false, problem: 'placeholder', index: null }

  it('zwei Sätze tauschen: abgelehnt', () => {
    expect(
      attempt('Anna weinte vorher. Berta lachte nachher.', {
        alt: '[PERSON] weinte vorher. [PERSON] lachte nachher.',
        neu: '[PERSON] lachte nachher. [PERSON] weinte vorher.'
      })
    ).toEqual(refused)
    expect(
      attempt(
        'Anna weinte vorher. Berta lachte nachher.',
        { alt: 'weinte vorher', neu: 'lachte nachher' },
        { alt: 'lachte nachher', neu: 'weinte vorher' }
      )
    ).toEqual(refused)
  })

  it.each([
    ['Umbruch im Satz', 'Anna schlägt\nBerta.', 'schlägt', 'wird geschlagen von'],
    [
      'hart umbrochener PDF-Absatz',
      'Gemäss Bericht hat Anna\nihre Schwester geschlagen, nämlich\nBerta.',
      'ihre Schwester geschlagen, nämlich',
      'Schläge erhalten, und zwar von'
    ]
  ])('%s: abgelehnt', (_name, stored, alt, neu) => {
    expect(attempt(stored, { alt, neu })).toEqual(refused)
  })

  it('ein einzelner Satz mit einer Person lässt sich korrigieren', () => {
    expect(
      attempt('Anna weinte vorher. Berta lachte nachher.', { alt: 'weinte', neu: 'schrie' })
    ).toMatchObject({ ok: true, changed: 1 })
  })
})
