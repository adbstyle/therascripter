// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'

vi.mock('electron', () => ({ app: {}, BrowserWindow: { getAllWindows: () => [] } }))

import { AiAccessRepository } from '../../db/repositories/AiAccessRepository'
import { LiteratureLinkRepository } from '../../db/repositories/LiteratureLinkRepository'
import { LiteratureRepository } from '../../db/repositories/LiteratureRepository'
import { applyTestSchema } from '../../db/__tests__/test-utils'
import { DossierService } from '../../services/DossierService'
import { LiteratureSearch } from '../../search/LiteratureSearch'
import { addWorkAt } from '../../search/__tests__/literatureHelpers'
import { indexLiterature } from '../../search/__tests__/literatureIndexing'
import type { AiAccessObjects } from '../../../shared/types/AiAccess'
import type { LiteratureTocEntry } from '../../../shared/types/Literature'
import { buildReadingText } from '../../../shared/utils/literatureReading'
import { countWords } from '../../../shared/utils/literatureText'
import { AiConnectionService } from '../AiConnectionService'
import { AiLiteratureService } from '../AiLiteratureService'
import { AiReadService } from '../AiReadService'
import { AiRequestService } from '../AiRequestService'
import { AiWriteService } from '../AiWriteService'
import { AI_TOOL_TEXTS, callAiTool, type AiToolContext, type AiToolResult } from '../aiTools'

/** Gezielt lesen in grossen Werken (#302), über die Werkzeuge wie eine KI-Anwendung. */
describe('Gezielt lesen in grossen Werken (#302)', () => {
  let db: Database.Database
  let connections: AiConnectionService
  let connectionId: string
  let dossierId: string
  let context: AiToolContext

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    connections = new AiConnectionService(db)
    const created = new DossierService(db).create({ firstName: 'Anna', lastName: 'Erste' })
    if (!created.ok) throw new Error(created.reason)
    dossierId = created.dossier.id
    const accepted = connections.accept('claude-desktop', 'Praxis', [{ dossierId, right: 'read' }])
    if (!accepted.ok) throw new Error(accepted.reason)
    connectionId = accepted.connection.id
    const reader = new AiReadService(db)
    const searcher = new LiteratureSearch({ db })
    context = {
      client: 'claude-desktop',
      setupComplete: () => true,
      connections,
      requests: new AiRequestService(() => {}),
      reader,
      literature: new AiLiteratureService(db, () => searcher),
      writer: new AiWriteService(db, reader, () => {}),
      accesses: new AiAccessRepository(db),
      flushEdits: async () => {}
    }
  })

  afterEach(() => db.close())

  function addBook(pages: string[], toc: LiteratureTocEntry[] = [], title = 'Lehrbuch'): void {
    addWorkAt(db, 'buch', title, pages)
    const insert = db.prepare("INSERT INTO literature_toc VALUES ('buch', 1, ?, ?, ?, ?, ?)")
    toc.forEach((e, ord) => insert.run(ord, e.level, e.title, e.part, e.para))
    new LiteratureLinkRepository(db).link('buch', { kind: 'dossier', id: dossierId })
  }

  const chapter = (level: number, title: string, part: number): LiteratureTocEntry => ({
    level,
    title,
    part,
    para: 0
  })

  /** Seite `i` hat genau `size` Wörter, alle verschieden. */
  const page = (i: number, size: number): string =>
    Array.from({ length: size }, (_, n) => `s${i}w${n}`).join(' ')
  const bookPages = (n: number, size = 300): string[] =>
    Array.from({ length: n }, (_, i) => page(i, size))
  const readingText = (pages: string[]): string =>
    buildReadingText(
      pages.map((text, ord) => ({ ord, text, missing: false })),
      'pdf'
    ).text

  const call = (tool: string, args: Record<string, unknown> = {}): Promise<AiToolResult> =>
    callAiTool(context, tool, { werk_id: 'buch', ...args })
  const read = (args: Record<string, unknown> = {}): Promise<AiToolResult> =>
    call('literatur_lesen', args)
  const toc = (args: Record<string, unknown> = {}): Promise<AiToolResult> =>
    call('literatur_inhaltsverzeichnis', args)
  const lastLog = (): AiAccessObjects =>
    new AiAccessRepository(db).page(connectionId, null).accesses[0].objects
  /** Der Werktext steht nach der ersten Leerzeile. */
  const body = ({ text }: AiToolResult): string => text.slice(text.indexOf('\n\n') + 2)

  const chapters = [
    chapter(1, 'Teil I', 0),
    chapter(2, 'Methoden', 1),
    chapter(2, 'Ergebnisse', 2),
    chapter(1, 'Teil II', 3)
  ]

  it('AC1, PC2: Verzeichnis mit Umfang je Kapitel, im Protokoll als Inhalt', async () => {
    addBook(bookPages(5), chapters)
    const answer = await toc()
    expect(answer.isError).toBe(false)
    expect(answer.text).toContain(
      "1. Teil I (rund 1'200 Wörter)\n  2. Methoden (rund 600 Wörter)\n  3. Ergebnisse (rund 600 Wörter)\n4. Teil II (rund 600 Wörter)"
    )
    expect(answer.text).not.toContain('s0w0')
    expect(lastLog()).toEqual({ works: ['buch'] })
  })

  it('NFR1: höchstens 3000 Wörter je Abruf, jeder Eintrag erreichbar', async () => {
    const long = 'a '.repeat(250).trim()
    const entries = Array.from({ length: 60 }, (_, i) =>
      chapter((i % 9) + 1, i % 2 ? long : `Kurz ${i}`, 0)
    )
    addBook(['Text'], entries, long)
    db.prepare('UPDATE literature_works SET author = ?, year = 2000').run(long)
    const seen: number[] = []
    let pages = 1
    for (let seite = 1; seite <= pages; seite++) {
      const { text, isError } = await toc({ seite, stand: '1' })
      expect(isError).toBe(false)
      expect(countWords(text)).toBeLessThanOrEqual(3000)
      pages = Number(/Seite \d+ von (\d+)/.exec(text)![1])
      seen.push(...[...text.matchAll(/^ *(\d+)\. /gm)].map((m) => Number(m[1])))
    }
    expect(pages).toBeGreaterThan(1)
    expect(seen).toEqual(entries.map((_, i) => i + 1))
    expect((await toc({ seite: pages + 1 })).text).toBe(AI_TOOL_TEXTS.noSuchPage(pages))
  })

  it('AC2: nur das Kapitel samt Unterkapiteln oder nur ein Unterkapitel', async () => {
    const pages = bookPages(5)
    addBook(pages, chapters)
    const whole = await read({ kapitel: 1, stand: '1' })
    // PDF: die Grenzseite gehört dazu; ohne Satzzeichen läuft der Absatz weiter
    expect(body(whole)).toBe(readingText(pages.slice(0, 4)))
    const sub = await read({ kapitel: 2, stand: '1' })
    expect(body(sub)).toBe(readingText(pages.slice(1, 3)))
    expect(sub.text).toContain('Kapitel 2: Teil I > Methoden')
    expect(lastLog()).toEqual({ works: ['buch'] })
  })

  it('ein langes Kapitel hat Teile', async () => {
    const pages = bookPages(30, 600)
    addBook(pages, [chapter(1, 'Alles', 0)])
    const first = await read({ kapitel: 1, stand: '1' })
    const teile = Number(/Teil 1 von (\d+)/.exec(first.text)![1])
    expect(first.text).toContain('literatur_lesen, kapitel 1, teil 2 und stand 1.')
    let joined = ''
    for (let teil = 1; teil <= teile; teil++) {
      joined += body(await read({ kapitel: 1, teil, stand: '1' }))
    }
    expect(joined).toBe(readingText(pages))
  })

  it('AC3, NFR2: rund um eine Stelle und lückenlos in beide Richtungen', async () => {
    const pages = bookPages(12)
    addBook(pages)
    const whole = readingText(pages)
    const at = whole.indexOf('s6w10 ')
    const first = await read({ stelle: at, stand: '1' })
    const windows = [body(first)]
    for (const direction of ['davor', 'danach'] as const) {
      let answer = first
      const label = direction === 'davor' ? 'Davor' : 'Danach'
      for (;;) {
        const next = new RegExp(`${label}: literatur_lesen mit stelle (\\d+)`).exec(answer.text)
        if (!next) break
        answer = await read({ stelle: Number(next[1]), richtung: direction, stand: '1' })
        expect(answer.isError).toBe(false)
        if (direction === 'davor') windows.unshift(body(answer))
        else windows.push(body(answer))
      }
    }
    expect(windows.join('')).toBe(whole)
    for (const window of windows) expect(countWords(window)).toBeLessThanOrEqual(1000)
    expect(lastLog()).toEqual({ works: ['buch'] })
    for (const args of [
      { stelle: 0, richtung: 'davor' },
      { stelle: whole.length, richtung: 'danach' },
      { stelle: whole.length + 1 }
    ]) {
      expect((await read({ ...args, stand: '1' })).text).toBe(AI_TOOL_TEXTS.noSuchPlace)
      expect(lastLog()).toEqual({ workInfos: ['buch'] })
    }
  })

  it('AC4: die Suche nennt Stelle und Kapitel, die Stelle führt zum Treffer', async () => {
    const pages = bookPages(5)
    pages[1] = `Ankerwort steht hier. ${page(1, 100)}.`
    addBook(pages, chapters)
    await indexLiterature(db)
    const found = await callAiTool(context, 'literatur_durchsuchen', { suchtext: 'Ankerwort' })
    const hit = /- Stelle (\d+), ([^:]*?), Wortlaut: /.exec(found.text)!
    // Der Abschnitt beginnt vor der Kapitelgrenze: beide Kapitel stehen dabei
    expect(hit[2]).toContain('Kapitel 2 (Teil I > Methoden)')
    const around = await read({ stelle: Number(hit[1]), stand: '1' })
    expect(body(around)).toContain('Ankerwort')
    expect(around.text).toMatch(/Kapitel \d \(.*\)\nText von Stelle/)
  })

  it('PC1: über 20000 Wörter kommt ohne Auswahl nur der Umfang', async () => {
    addBook(bookPages(67, 300), [chapter(1, 'Geheimkapitel', 0)])
    for (const args of [{}, { teil: 2 }, { ganzes_werk: false }]) {
      const answer = await read(args)
      expect(answer.isError).toBe(false)
      expect(answer.text).toContain("Umfang: rund 20'000 Wörter")
      expect(answer.text).toContain('Inhaltsverzeichnis mit 1 Eintrag')
      expect(answer.text).toContain('ganzes_werk true')
      expect(answer.text).not.toContain('s0w0')
      expect(answer.text).not.toContain('Geheimkapitel')
      expect(lastLog()).toEqual({ workInfos: ['buch'] })
    }
    const whole = await read({ ganzes_werk: true })
    expect(body(whole).startsWith('s0w0 ')).toBe(true)
    expect(whole.text).toContain('literatur_lesen, ganzes_werk true, teil 2 und stand 1.')
    expect(lastLog()).toEqual({ works: ['buch'] })
  })

  it('genau 20000 Wörter kommen als Text; ohne Verzeichnis sagt die Übersicht das', async () => {
    addBook(bookPages(40, 500))
    expect(body(await read()).startsWith('s0w0 ')).toBe(true)
    db.prepare('UPDATE literature_works SET word_count = 20001').run()
    expect((await read()).text).toContain('Dieses Werk hat kein Inhaltsverzeichnis.')
  })

  it('veralteter Stand, fehlende Kapitel, leere Kapitel', async () => {
    addBook(['eins', ''], [chapter(1, 'Text', 0), chapter(1, 'Leer', 1)])
    for (const args of [{ kapitel: 1 }, { stelle: 0 }]) {
      expect((await read({ ...args, stand: '7' })).text).toBe(AI_TOOL_TEXTS.workStale)
    }
    expect((await toc({ stand: '7' })).text).toBe(AI_TOOL_TEXTS.workStale)
    expect((await read({ kapitel: 3, stand: '1' })).text).toBe(AI_TOOL_TEXTS.noSuchChapter(2))
    expect((await read({ kapitel: 2, stand: '1' })).text).toBe(AI_TOOL_TEXTS.emptyChapter)
    expect(lastLog()).toEqual({ workInfos: ['buch'] })
    expect((await toc()).text).toContain('2. Leer (kein Text)')
    db.prepare('DELETE FROM literature_toc').run()
    for (const answer of [await toc(), await read({ kapitel: 1, stand: '1' })]) {
      expect(answer).toEqual({ isError: true, text: AI_TOOL_TEXTS.noChapters })
      expect(lastLog()).toEqual({ workInfos: ['buch'] })
    }
  })

  it('unpassende Angaben werden erklärt und lesen nichts', async () => {
    addBook(['eins'])
    const cases: [Record<string, unknown>, string][] = [
      [{ kapitel: 1, stelle: 0, stand: '1' }, AI_TOOL_TEXTS.severalSelections],
      [{ kapitel: 1, ganzes_werk: true, stand: '1' }, AI_TOOL_TEXTS.severalSelections],
      [{ richtung: 'davor' }, AI_TOOL_TEXTS.directionWithoutPlace],
      [{ stelle: 0, teil: 1, stand: '1' }, AI_TOOL_TEXTS.partWithPlace],
      [{ kapitel: 1 }, AI_TOOL_TEXTS.selectionWithoutStand],
      [{ stelle: 0 }, AI_TOOL_TEXTS.selectionWithoutStand]
    ]
    for (const [args, text] of cases) {
      expect(await read(args)).toEqual({ isError: true, text })
      expect(lastLog()).toEqual({})
    }
  })

  it('ohne Recht: kein Titel, kein Verzeichnis, kein Werk im Protokoll', async () => {
    addBook(['eins'], [chapter(1, 'Geheimkapitel', 0)], 'Geheimtitel')
    connections.setRights(connectionId, [])
    for (const answer of [await toc(), await read(), await read({ kapitel: 1, stand: '1' })]) {
      expect(answer).toEqual({ isError: true, text: AI_TOOL_TEXTS.workNotFound })
      expect(lastLog()).toEqual({})
    }
  })

  it('PDF: Verzeichnis und Kapitel, die Grenzseite gehört zu beiden (#303)', async () => {
    addBook(
      ['Anfang eins.', 'Ende eins. Beginn zwei.', 'Rest zwei.'],
      [chapter(1, 'Eins', 0), chapter(1, 'Zwei', 1)]
    )
    expect((await toc()).text).toContain('1. Eins (rund 6 Wörter)\n2. Zwei (rund 6 Wörter)')
    expect(body(await read({ kapitel: 1, stand: '1' }))).toContain(
      'Anfang eins.\nEnde eins. Beginn zwei.'
    )
    expect(body(await read({ kapitel: 1, stand: '1' }))).not.toContain('Rest')
    const second = await read({ kapitel: 2, stand: '1' })
    expect(body(second)).toContain('Ende eins. Beginn zwei.\nRest zwei.')
    expect(second.text).not.toMatch(/PDF/i)
  })

  const lose = (...ords: number[]): void => {
    for (const ord of ords) {
      db.prepare("UPDATE literature_parts SET state = 'empty' WHERE ord = ?").run(ord)
    }
  }
  const head = ({ text }: AiToolResult): string => text.slice(0, text.indexOf('\n\n'))

  it('eine Stelle nennt das Kapitel am Anfang und jedes, das im Text beginnt', async () => {
    const pages = bookPages(14, 60)
    addBook(
      pages,
      Array.from({ length: 13 }, (_, i) => chapter(1, `K${i + 1}`, i + 1))
    )
    const whole = readingText(pages)
    const start = (i: number): number => whole.indexOf(`s${i}w0 `)

    const all = head(await read({ stelle: start(5), stand: '1' }))
    expect(all).toContain(`ausserhalb der Kapitel\nText von Stelle 0 bis ${whole.length}.\n`)
    expect(all).toContain(`Ab Stelle ${start(1)}: Kapitel 1 (K1)\n`)
    expect(all).toContain(`Ab Stelle ${start(10)}: Kapitel 10 (K10)\nund weitere\n`)
    expect(all).not.toContain('(K11)')
    expect(all).toContain(`Angefragte Stelle: ${start(5)}.`)

    const after = head(await read({ stelle: start(12), richtung: 'danach', stand: '1' }))
    expect(after).toMatch(/Kapitel 11 \(K11\) oder Kapitel 12 \(K12\)\nText von Stelle/)
    expect(after).toContain(`Ab Stelle ${start(13)}: Kapitel 13 (K13)`)
    expect(after).not.toContain('Angefragte Stelle')

    const before = head(await read({ stelle: start(2), richtung: 'davor', stand: '1' }))
    expect(before).toContain('ausserhalb der Kapitel\nText von Stelle 0')
    expect(before).toContain(`Ab Stelle ${start(1)}: Kapitel 1 (K1)`)
    expect(before).not.toContain('(K2)')
  })

  it('Text vor dem ersten Kapitel steht im Verzeichnis und heisst bei Treffern so', async () => {
    const pages = [`Ankerwort ${page(0, 4000)}.`, page(1, 100)]
    addBook(pages, [chapter(1, 'Erstes', 1)])
    expect((await toc()).text).toContain(
      "Vor dem ersten Kapitel: rund 4'000 Wörter, literatur_lesen mit stelle 0, richtung danach und stand 1."
    )
    await indexLiterature(db)
    const found = await callAiTool(context, 'literatur_durchsuchen', { suchtext: 'Ankerwort' })
    expect(found.text).toContain('- Stelle 0, ausserhalb der Kapitel, Wortlaut: ')
  })

  it('fehlende Seiten werden gezählt, der Text bleibt', async () => {
    addBook(['Eins.', '', 'Drei.', ''], [chapter(1, 'A', 0), chapter(1, 'B', 2)])
    const unchanged = body(await read())
    lose(1, 3)
    const two = 'In diesem Bereich fehlt der Text von 2 Seiten oder Abschnitten.'
    const one = 'In diesem Bereich fehlt der Text von 1 Seite oder 1 Abschnitt.'
    const whole = await read()
    expect(head(whole)).toContain(two)
    expect(body(whole)).toBe(unchanged)
    expect(head(await read({ kapitel: 1, stand: '1' }))).toContain(one)
    expect(head(await read({ kapitel: 2, stand: '1' }))).toContain(one)
    expect(head(await read({ stelle: 0, stand: '1' }))).toContain(two)
    expect((await toc()).text).toContain(
      '1. A (rund 2 Wörter, unvollständig)\n2. B (rund 1 Wort, unvollständig)'
    )
  })

  it('PDF aus dem Bestand: das Verzeichnis wird noch eingelesen', async () => {
    addBook(bookPages(67, 300))
    db.prepare('UPDATE literature_works SET toc_attempts_left = 2').run()
    for (const answer of [await toc(), await read({ kapitel: 1, stand: '1' })]) {
      expect(answer).toEqual({ isError: true, text: AI_TOOL_TEXTS.chaptersPending })
      expect(lastLog()).toEqual({ workInfos: ['buch'] })
    }
    const overview = await read()
    expect(overview.text).toContain('liest das Inhaltsverzeichnis noch ein')
    expect(overview.text).not.toContain('hat kein Inhaltsverzeichnis')
  })

  it('ein entferntes Werk hat kein Verzeichnis mehr', async () => {
    addBook(['eins'], [chapter(1, 'A', 0)])
    new LiteratureRepository(db).markDeleting('buch')
    expect((await toc()).text).toBe(AI_TOOL_TEXTS.workNotFound)
  })
})
