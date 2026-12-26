// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { createRedactor, type RedactionSource } from '../aiRedaction'
import { speakerScopeNote } from '../../../shared/utils/speakerNames'

const chip = (original: unknown, type: string, number: number, entityId = `${type}${number}`) => ({
  type: 'placeholderChip',
  attrs: { original, type, number, entityId }
})
const doc = (...content: unknown[]): unknown => ({
  type: 'doc',
  content: [{ type: 'paragraph', content }]
})
const redactor = (source: Partial<RedactionSource> = {}): ((text: string) => string) =>
  createRedactor({ document: doc(), entityMap: {}, snapshots: [], blocklist: [], ...source })
const blocked = (...terms: string[]): RedactionSource['blocklist'] =>
  terms.map((term) => ({ term, placeholderType: 'PERSON' as const }))

describe('Quellen und Ränge', () => {
  it('Chip → Token mit Nummer; abweichendes Map-Original gilt ebenso', () => {
    const redact = redactor({
      document: doc(chip('Anna', 'PERSON', 1)),
      entityMap: { PERSON1: { original: 'Anni', placeholder: '[PERSON 1]', type: 'PERSON' } }
    })
    expect(redact('Anna und Anni')).toBe('[PERSON 1] und [PERSON 1]')
  })

  it('Chip ohne Original nimmt das der EntityMap; Einträge ohne Text zählen nicht', () => {
    const redact = redactor({
      document: doc(chip(null, 'ORT', 2)),
      entityMap: {
        ORT2: { original: 'Winterthur', placeholder: '[ORT 2]', type: 'ORT' },
        kaputt: { original: 7, type: 'ORT' },
        leer: null
      }
    })
    expect(redact('in Winterthur')).toBe('in [ORT 2]')
  })

  it('Map, Snapshot und Sperrliste ohne Nummer', () => {
    const redact = redactor({
      entityMap: { x: { original: 'Uster', placeholder: '[ORT 9]', type: 'ORT' } },
      snapshots: [{ '[ORGANISATION 1]': 'Klinik Sonnenhalde' }],
      blocklist: blocked('Brändli')
    })
    expect(redact('Uster, Klinik Sonnenhalde, Brändli')).toBe('[ORT], [ORGANISATION], [PERSON]')
  })

  it('zwei Token für denselben Text: ohne Nummer; zwei Typen: SONSTIGES', () => {
    const redact = redactor({
      document: doc(
        chip('Kim', 'PERSON', 1),
        chip('Kim', 'PERSON', 2),
        chip('Zug', 'ORT', 1),
        chip('Zug', 'PERSON', 3)
      )
    })
    expect(redact('Kim in Zug')).toBe('[PERSON] in [SONSTIGES]')
  })

  it('der Chip gewinnt gegen die Sperrliste', () => {
    const redact = redactor({
      document: doc(chip('Anna', 'PERSON', 1)),
      blocklist: blocked('anna')
    })
    expect(redact('ANNA')).toBe('[PERSON 1]')
  })

  it('Namensteile: gross ja, klein nein, Verwandtschaft nie', () => {
    const redact = redactor({ document: doc(chip('Tante Rosa Stark', 'PERSON', 1)) })
    expect(redact('Rosa ist stark, sagt Tante. Stark.')).toBe(
      '[PERSON] ist stark, sagt Tante. [PERSON].'
    )
  })
})

describe('Namen in anderer Form', () => {
  it('lange Zeichenfolgen ohne Leerraum bleiben schnell', () => {
    const redact = createRedactor({
      document: {},
      entityMap: { a: { original: 'Anna Müller', type: 'PERSON' } },
      snapshots: [],
      blocklist: []
    })
    const text = 'x.'.repeat(50_000)
    const start = Date.now()
    expect(redact(text)).toBe(text)
    expect(Date.now() - start).toBeLessThan(1_000)
  })

  it('klein geschrieben in E-Mail- und Web-Adressen', () => {
    const redact = createRedactor({
      document: {},
      entityMap: { a: { original: 'Anna Müller', type: 'PERSON' } },
      snapshots: [],
      blocklist: []
    })
    expect(redact('anna.mueller@bluewin.ch')).toBe('[PERSON].[PERSON]@bluewin.ch')
    expect(redact('www.mueller-praxis.ch')).toBe('www.[PERSON]-praxis.ch')
    expect(redact('der müller, a@b.ch')).toBe('der müller, a@b.ch')
  })

  it('nur im Genitiv erfasst: die Grundform gilt auch', () => {
    const redact = redactor({ document: doc(chip('Annas', 'PERSON', 1)) })
    expect(redact('Konflikt mit Anna, Annas Mutter')).toBe(
      'Konflikt mit [PERSON], [PERSON 1] Mutter'
    )
    const full = redactor({ document: doc(chip('Hans Müllers', 'PERSON', 1)) })
    expect(full('Müller und Hans Müller')).toBe('[PERSON] und [PERSON]')
  })

  it('Namensteile mit zwei Buchstaben, Titel und Partikel nicht', () => {
    const redact = redactor({ document: doc(chip('Dr De Mai Vu', 'PERSON', 1)) })
    expect(redact('Erstgespräch Vu, Dr De und vu')).toBe('Erstgespräch [PERSON], Dr De und vu')
  })

  it.each(["'", '\u2019', '\u2018', '\u02bc'])('Apostroph %j in beide Richtungen', (mark) => {
    const typed = redactor({ blocklist: blocked("D'Angelo") })
    expect(typed(`mit D${mark}Angelo.`)).toBe('mit [PERSON].')
    const found = redactor({ document: doc(chip(`D${mark}Angelo`, 'PERSON', 1)) })
    expect(found("D'Angelo")).toBe('[PERSON 1]')
  })

  it('Sprecher-Labels bleiben, «Person B.» wird geprüft', () => {
    const redact = redactor({
      document: doc(chip('B.', 'PERSON', 1)),
      blocklist: blocked('Person')
    })
    expect(redact('[Person B]: Person B berichtet')).toBe('[Person B]: Person B berichtet')
    expect(redact('Frau B. kommt')).toBe('Frau [PERSON 1]. kommt')
    expect(redact('Person B.')).toBe('[PERSON] [PERSON 1].')
  })
})

describe('Treffer', () => {
  const anna = redactor({ blocklist: blocked('Anna Müller', 'Anna') })

  it.each([
    ['«Anna» sagt', '«[PERSON]» sagt'],
    ['„Anna“ und Anna’s', '„[PERSON]“ und [PERSON]’s'],
    ['ANNA-MUELLER', '[PERSON]'],
    ['Anna\nMüller', '[PERSON]'],
    ['Anna\u00a0Müller', '[PERSON]'],
    ['Bericht_Anna_2026', 'Bericht_[PERSON]_2026'],
    ['Annas Heft', '[PERSON]s Heft'],
    ['An\u00adna Mu\u0308ller', '[PERSON]'],
    ['Die Annahme', 'Die Annahme']
  ])('%j', (input, expected) => {
    expect(anna(input)).toBe(expected)
  })

  it('kurze Begriffe und Zahlen nur als Ganzes', () => {
    const redact = redactor({ blocklist: blocked('Jan', '12.03.1980') })
    expect(redact('Januar, 12.03.19801, am 12.03.1980.')).toBe('Januar, 12.03.19801, am [PERSON].')
  })

  it('ß/ss, Ligaturen und Umlaute', () => {
    const redact = redactor({ blocklist: blocked('Gross', 'Steffi') })
    expect(redact('Groß und Ste\ufb00i')).toBe('[PERSON] und [PERSON]')
  })

  it('Überlappendes ohne Rest', () => {
    const redact = redactor({ blocklist: blocked('Anna Maria', 'Maria Huber') })
    expect(redact('Anna Maria Huber kommt')).toBe('[PERSON] kommt')
  })

  it('Platzhalter bleiben heil, ähnliche Klammern werden geprüft', () => {
    const redact = redactor({ blocklist: blocked('Ort', 'Person', 'Müller', '0791234567') })
    expect(redact('[ORT 1] [Person A]: Ort')).toBe('[ORT 1] [Person A]: [PERSON]')
    expect(redact('[MÜLLER 1] [KONTAKT 0791234567]')).toBe('[[PERSON] 1] [KONTAKT [PERSON]]')
  })

  it('eingefügte Rollen aus anderen Sitzungen', () => {
    expect(redactor()('[Klient:in 1]: Hallo [Mutter 2]: ja [PERSON 3]')).toBe(
      '[Sprecher]: Hallo [Sprecher]: ja [PERSON 3]'
    )
  })

  it('eingefügte Sicht-Zeilen', () => {
    const dossiers = [
      { id: 'a', firstName: 'Anna', lastName: 'Meier' },
      { id: 'b', firstName: 'Ben', lastName: 'Frei' }
    ]
    for (const form of ['text', 'markdown'] as const) {
      for (const viewMode of ['plain', 'pseudonymized'] as const) {
        const note = speakerScopeNote({
          form,
          viewMode,
          speakerNames: { A: 'Klient:in 1' },
          dossiers,
          dossierId: 'a'
        })
        expect(redactor()(`${note}\nWeiter`)).toBe('Weiter')
      }
    }
  })

  it('150\u2019000 Zeichen und 1\u2019000 Begriffe unter 3 s', () => {
    const terms = Array.from({ length: 1000 }, (_, i) => `Name${i}x`)
    const text = 'Ein längerer Satz über Name7x und andere Dinge. '.repeat(3200)
    const start = performance.now()
    const result = redactor({ blocklist: blocked(...terms) })(text)
    expect(performance.now() - start).toBeLessThan(3000)
    expect(text.length).toBeGreaterThan(150_000)
    expect(result).not.toContain('Name7x')
  })
})

describe('Muster je Endung (#262)', () => {
  it('Begriffe aller Endungen am selben Ort; der längste gilt', () => {
    const redact = redactor({ blocklist: blocked('Müller', 'Müller 12', 'Mü', '12 Müller') })
    expect(redact('Müller 12, Müllers, Mü und 12 Müller')).toBe(
      '[PERSON], [PERSON]s, [PERSON] und [PERSON]'
    )
    expect(redact('Müller 123, Müs, 112 Müllerin')).toBe('[PERSON] 123, [PERSON]s, 112 Müllerin')
  })

  it('1000 Begriffe lassen sich schnell übersetzen', () => {
    const terms = Array.from({ length: 1000 }, (_, i) => `Begriff${i}wort`)
    const started = performance.now()
    for (let i = 0; i < 20; i++) {
      const redact = redactor({ blocklist: blocked(...terms) })
      expect(redact(`Ein Begriff${i}wort.`)).toBe('Ein [PERSON].')
    }
    expect(performance.now() - started).toBeLessThan(2000)
  })
})

describe('Herkunft jedes Zeichens (#263)', () => {
  const redact = createRedactor({
    document: doc(chip('Anna', 'PERSON', 1)),
    entityMap: {},
    snapshots: [],
    blocklist: blocked('Zürich', 'Fischer')
  })

  it.each([
    'Anna in Zu\u0308rich, gut.',
    'Die Pﬂege von Fi\u00ADscher',
    'Sprechernamen aus der Sicht eines von 2 Patientendossiers.\n[Mutter 2]: Anna',
    '[PERSON 1] und Person A: Annas Haus',
    '',
    '\u200BAnna\u200B',
    '\u1100\u1161 Anna'
  ])('trace liefert denselben Text: %j', (text) => {
    const traced = redact.trace(text)
    expect(traced.text).toBe(redact(text))
    expect(traced.start).toHaveLength(traced.text.length)
    expect(traced.end).toHaveLength(traced.text.length)
    expect(traced.locked).toHaveLength(traced.text.length)
  })

  it('Quellbereiche ergeben den Wortlaut und sperren Geschwärztes', () => {
    const traced = redact.trace('Bei Zu\u0308rich.')
    const from = traced.text.indexOf('[ORT]') >= 0 ? traced.text.indexOf('[ORT]') : 4
    const to = traced.text.length - 1
    expect(traced.source.slice(traced.start[from], traced.end[to - 1])).toBe('Zu\u0308rich')
    expect(traced.locked.slice(from, to).every(Boolean)).toBe(true)
    expect(traced.locked[0]).toBe(false)
  })
})

describe('numbered: false (#265)', () => {
  const source = {
    document: {
      content: [
        {
          type: 'placeholderChip',
          attrs: { type: 'PERSON', number: 1, original: 'Anna' }
        }
      ]
    },
    entityMap: {},
    snapshots: [],
    blocklist: []
  }

  it('ersetzt ohne Nummer und lässt geschriebene Platzhalter stehen', () => {
    expect(createRedactor(source)('Anna und [PERSON 1]')).toBe('[PERSON 1] und [PERSON 1]')
    expect(createRedactor({ ...source, numbered: false })('Anna und [PERSON 1]')).toBe(
      '[PERSON] und [PERSON 1]'
    )
  })
})

describe('Begriffe, in denen schon ein Platzhalter steht', () => {
  it.each([
    ['Anna Tobler', 'Anna', '[PERSON 1] Tobler kam', '[PERSON 1] [PERSON] kam'],
    ['Praxis Sonnenberg', 'Sonnenberg', 'Praxis [PERSON 1] ruft', '[PERSON] [PERSON 1] ruft'],
    ['Haus zur Linde', 'Linde', 'im Haus zur [PERSON 1].', 'im [PERSON] [PERSON 1].'],
    ['Haus zur Linde', 'zur', 'im Haus [PERSON 1] Linde.', 'im [PERSON] [PERSON 1] [PERSON].']
  ])('verdeckt den Rest von «%s» neben «%s»', (term, original, text, shown) => {
    const redact = redactor({
      document: doc(chip(original, 'PERSON', 1)),
      blocklist: blocked(term)
    })
    expect(redact(text)).toBe(shown)
  })

  it('auch bei Werten aus anderen Einträgen und mehreren Wortlauten', () => {
    const redact = redactor({
      document: doc(chip('März', 'DATUM', 1), chip('Beat', 'PERSON', 1)),
      snapshots: [{ '[PERSON 1]': 'Anna' }],
      entityMap: { x: { original: '5. März 1980', type: 'DATUM' } },
      blocklist: blocked('Anna Tobler')
    })
    expect(redact('geb. 5. [DATUM 1] 1980')).toBe('geb. [DATUM]. [DATUM 1] [DATUM]')
    expect(redact('[PERSON 1] Tobler')).toBe('[PERSON 1] [PERSON]')
  })

  it('lässt eine Genitivendung und unbeteiligte Wörter stehen', () => {
    const redact = redactor({ document: doc(chip('Anna', 'PERSON', 1)) })
    expect(redact('[PERSON 1]s Bruder, [PERSON 1] kam')).toBe('[PERSON 1]s Bruder, [PERSON 1] kam')
  })
})

describe('lange Folgen von Trennern vor einem Platzhalter', () => {
  it.each([' ', '_', '-', '\n'])('zählt als ein Zeichen: %j', (separator) => {
    const redact = redactor({
      snapshots: [{ '[PERSON 1]': 'Sonnenberg' }],
      blocklist: blocked('Praxis Sonnenberg')
    })
    const run = separator.repeat(200)
    expect(redact(`Praxis${run}[PERSON 1]`)).toBe(`[PERSON]${run}[PERSON 1]`)
  })
})

describe('Platzhalter mit vielen Wortlauten', () => {
  const others = (prefix: string, count: number): Record<string, unknown>[] =>
    Array.from({ length: count }, (_, i) => ({ '[PERSON 1]': `${prefix}${i}` }))

  it('findet den Begriff, egal an welcher Stelle der Wortlaut in der Liste steht', () => {
    const redact = redactor({
      snapshots: [
        ...others('Eins', 20),
        { '[PERSON 1]': 'Anna' },
        { '[PERSON 2]': 'Maria' },
        ...Array.from({ length: 17 }, (_, i) => ({ '[PERSON 2]': `Zwei${i}` }))
      ],
      blocklist: blocked('Anna Maria Tobler')
    })
    expect(redact('[PERSON 1] [PERSON 2] Tobler kam')).toBe('[PERSON 1] [PERSON 2] [PERSON] kam')
  })

  it('prüft die Wortgrenze an jedem Vorkommen des Platzhalters neu', () => {
    const redact = redactor({
      snapshots: [{ '[ORT 1]': '5' }],
      blocklist: blocked('5 Tannen')
    })
    expect(redact('1[ORT 1] Tannen, [ORT 1] Tannen')).toBe('1[ORT 1] Tannen, [ORT 1] [PERSON]')
  })

  it('wächst nicht mit dem Produkt der Wortlaute', () => {
    const snapshots = Array.from({ length: 15 }, (_, i) =>
      Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`[PERSON ${n}]`, `Wort${n}x${i}`]))
    )
    const terms = Array.from({ length: 3000 }, (_, i) => `Name${i} Nachname`)
    const redact = redactor({ snapshots, blocklist: blocked(...terms) })
    const text = '[PERSON 1] sprach heute mit [PERSON 3] über die Arbeit und die Familie.\n'.repeat(
      1000
    )
    const started = performance.now()
    expect(redact(text)).toBe(text)
    // Lokal gut 1 s, auf dem CI-Runner bis 9 s. Wüchse die Zeit wieder mit dem Produkt
    // der Wortlaute, wären es Minuten.
    expect(performance.now() - started).toBeLessThan(30_000)
  }, 60_000)
})
