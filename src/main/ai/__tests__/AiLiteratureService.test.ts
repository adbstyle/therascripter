// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'

vi.mock('electron', () => ({ app: {}, BrowserWindow: { getAllWindows: () => [] } }))

import {
  AI_SEARCH_WAIT_MS,
  AiLiteratureService,
  SECTION_MAX_CHARS,
  type AiLiteratureResult,
  type AiLiteratureScan,
  type AiWorkSelection
} from '../AiLiteratureService'
import { AiConnectionService } from '../AiConnectionService'
import { AiRequestService } from '../AiRequestService'
import { AiReadService } from '../AiReadService'
import { AiWriteService } from '../AiWriteService'
import { AiAccessRepository } from '../../db/repositories/AiAccessRepository'
import { AI_TOOL_TEXTS, callAiTool, type AiToolContext } from '../aiTools'
import {
  LiteratureSearch,
  type AiLiteratureSearcher,
  type LiteratureHitRef
} from '../../search/LiteratureSearch'
import { LiteratureRepository } from '../../db/repositories/LiteratureRepository'
import { LiteratureLinkRepository } from '../../db/repositories/LiteratureLinkRepository'
import { SessionRepository } from '../../db/repositories/SessionRepository'
import { SessionDossierRepository } from '../../db/repositories/SessionDossierRepository'
import { DossierService } from '../../services/DossierService'
import { buildReadingText } from '../../../shared/utils/literatureReading'
import { applyTestSchema } from '../../db/__tests__/test-utils'
import { addWork } from '../../search/__tests__/literatureHelpers'
import { indexLiterature } from '../../search/__tests__/literatureIndexing'

describe('AiLiteratureService (#284)', () => {
  let db: Database.Database
  let connections: AiConnectionService
  let connectionId: string
  let links: LiteratureLinkRepository
  let works: LiteratureRepository
  let dossier: { id: string; publicId: string }
  let hidden: { id: string; publicId: string }
  let searcher: AiLiteratureSearcher
  let service: AiLiteratureService

  const createDossier = (lastName: string): { id: string; publicId: string } => {
    const created = new DossierService(db).create({ firstName: 'Anna', lastName })
    if (!created.ok) throw new Error(created.reason)
    return created.dossier
  }

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    connections = new AiConnectionService(db)
    links = new LiteratureLinkRepository(db)
    works = new LiteratureRepository(db)
    dossier = createDossier('Erste')
    hidden = createDossier('Verborgen')
    const accepted = connections.accept('claude-desktop', 'Praxis', [
      { dossierId: dossier.id, right: 'read' }
    ])
    if (!accepted.ok) throw new Error(accepted.reason)
    connectionId = accepted.connection.id
    searcher = new LiteratureSearch({ db })
    service = new AiLiteratureService(db, () => searcher)
  })

  afterEach(() => {
    vi.useRealTimers()
    db.close()
  })

  const link = (workId: string, id = dossier.id): boolean =>
    links.link(workId, { kind: 'dossier', id })

  function session(status: 'review' | 'queued', ...dossierIds: string[]): string {
    const sessions = new SessionRepository(db)
    const { id } = sessions.create({ title: 'Sitzung', type: 'audio' })
    sessions.update(id, { status })
    for (const dossierId of dossierIds) {
      new SessionDossierRepository(db).assign(id, dossierId, new Date().toISOString())
    }
    return id
  }

  const whole = (teil: number): AiWorkSelection => ({ kind: 'whole', teil, explicit: true })

  const viaSession = (workId: string, sessionId: string): boolean =>
    links.link(workId, { kind: 'session', id: sessionId })

  async function search(
    query: string,
    patch: { publicId?: string; workId?: string } = {}
  ): Promise<AiLiteratureScan> {
    const scan = await service.scan(
      connectionId,
      { query, publicId: patch.publicId ?? null, workId: patch.workId ?? null },
      performance.now() + AI_SEARCH_WAIT_MS
    )
    if (typeof scan === 'string') throw new Error(scan)
    return scan
  }

  const result = (scan: AiLiteratureScan): AiLiteratureResult => {
    const found = service.searchResult(connectionId, scan)
    if (typeof found === 'string') throw new Error(found)
    return found
  }

  it('direkt und über Einträge; ein unfertiger Eintrag wird nicht genannt, Verborgenes nie', () => {
    addWork(db, 'direkt', ['eins'])
    addWork(db, 'eintrag', ['zwei'])
    addWork(db, 'unfertig', ['drei'])
    addWork(db, 'fremd', ['vier'])
    link('direkt')
    const ready = session('review', dossier.id, hidden.id)
    viaSession('direkt', ready)
    viaSession('eintrag', ready)
    viaSession('unfertig', session('queued', dossier.id))
    link('fremd', hidden.id)

    const page = service.works(connectionId, dossier.publicId, 1)!
    expect(page.total).toBe(3)
    const byId = new Map(page.items.map((item) => [item.id, item]))
    expect(byId.get('direkt')).toMatchObject({ direct: true, entries: [ready] })
    expect(byId.get('eintrag')).toMatchObject({ direct: false, entries: [ready] })
    expect(byId.get('unfertig')).toMatchObject({ direct: false, entries: [] })
    expect(service.read(connectionId, 'unfertig', whole(1), null).kind).toBe('text')
    expect(service.read(connectionId, 'fremd', whole(1), null)).toEqual({ kind: 'not-found' })
    expect(service.works(connectionId, hidden.publicId, 1)).toBeNull()
  })

  it('Entzug, Lösen und Entfernen gelten beim nächsten Aufruf', () => {
    for (const id of ['a', 'b']) {
      addWork(db, id, ['Text'])
      link(id)
    }
    links.unlink('a', { kind: 'dossier', id: dossier.id })
    works.markDeleting('b')
    expect(service.read(connectionId, 'a', whole(1), null)).toEqual({ kind: 'not-found' })
    expect(service.read(connectionId, 'b', whole(1), null)).toEqual({ kind: 'not-found' })
    link('a')
    expect(service.read(connectionId, 'a', whole(1), null).kind).toBe('text')
    connections.setRights(connectionId, [])
    expect(service.read(connectionId, 'a', whole(1), null)).toEqual({ kind: 'not-found' })
  })

  it('alle Teile eines grossen Buchs ergeben den Lesetext; alter Stand wird abgelehnt', () => {
    const pages = Array.from({ length: 300 }, (_, i) =>
      `Kapitel ${i}. ${'Ein Satz über den Alltag. '.repeat(150)}und so`.trim()
    )
    addWork(db, 'buch', pages)
    link('buch')
    const first = service.read(connectionId, 'buch', whole(1), null)
    if (first.kind !== 'text') throw new Error(first.kind)
    expect(first.teile).toBeGreaterThan(20)
    let joined = ''
    for (let teil = 1; teil <= first.teile; teil++) {
      const read = service.read(connectionId, 'buch', whole(teil), first.stand)
      if (read.kind !== 'text') throw new Error(read.kind)
      joined += read.text
    }
    const parts = pages.map((text, ord) => ({ ord, text, missing: false }))
    expect(joined).toBe(buildReadingText(parts, 'pdf').text)
    expect(joined.length).toBeGreaterThan(1_000_000)
    expect(service.read(connectionId, 'buch', whole(99), null)).toEqual({
      kind: 'no-such-part',
      last: first.teile
    })
    expect(service.read(connectionId, 'buch', whole(1), '7')).toEqual({ kind: 'stale' })
  })

  it('jeder Zustand: in Aufbereitung, gescheitert, ohne Text, teilweise, im Neuaufbau', () => {
    const create = (id: string): void => {
      works.create({ id, format: 'pdf', fileName: 'f.pdf', title: id, author: '', year: null })
      link(id)
    }
    create('neu')
    create('kaputt')
    works.failBuild('kaputt', 1, 'damaged')
    addWork(db, 'leer', [''])
    link('leer')
    addWork(db, 'gut', ['Text'])
    link('gut')
    works.queueBuild('gut', 'ocr')
    const stateOf = (id: string): unknown =>
      service.works(connectionId, dossier.publicId, 1)!.items.find((w) => w.id === id)!.state
    expect(stateOf('neu')).toMatchObject({ text: 'pending' })
    expect(stateOf('kaputt')).toMatchObject({ text: 'failed' })
    expect(stateOf('leer')).toMatchObject({ text: 'none' })
    expect(stateOf('gut')).toMatchObject({ text: 'full', rebuilding: true })
    expect(service.read(connectionId, 'neu', whole(1), null)).toMatchObject({
      kind: 'no-text',
      state: { text: 'pending' }
    })
  })

  it('liefert je Stelle den Abschnitt mit Teil, gekürzt ohne halbe Zeichen', async () => {
    addWork(db, 'a', [`Ankerwort ${'x'.repeat(SECTION_MAX_CHARS - 11)}😀 Ende`])
    link('a')
    await indexLiterature(db)
    const [work] = result(await search('Ankerwort')).works
    expect(work.places[0]).toMatchObject({ at: 0, chapters: [], kind: 'exact' })
    const { text } = work.places[0]
    expect(text.startsWith('Ankerwort')).toBe(true)
    expect(text.endsWith('x…')).toBe(true)
    expect(text).not.toMatch(/[\uD800-\uDFFF]/)
  })

  it('beide IDs: das Werk muss mit diesem Patientendossier verknüpft sein', async () => {
    addWork(db, 'a', ['Text'])
    link('a', hidden.id)
    connections.setRights(connectionId, [
      { dossierId: dossier.id, right: 'read' },
      { dossierId: hidden.id, right: 'write' }
    ])
    await expect(
      service.scan(
        connectionId,
        { query: 'Text', publicId: dossier.publicId, workId: 'a' },
        performance.now()
      )
    ).resolves.toBe('work-not-found')
  })

  it('neuer Text während der Suche: die Stelle fällt weg', async () => {
    addWork(db, 'a', ['Ankerwort'])
    link('a')
    await indexLiterature(db)
    const scan = await search('Ankerwort')
    expect(scan.hits).toHaveLength(1)
    const gen = works.queueBuild('a', 'auto')!
    works.startBuild('a', gen, 1, 'text')
    works.finishPart(works.claimNextPart('a', gen, ['text'])!, { state: 'done', text: 'Anders' })
    works.publish('a')
    expect(result(scan).works).toEqual([])
    expect(result(scan).incomplete).toBe(1)
  })

  const fake = (complete: AiLiteratureSearcher['complete']): void => {
    const hit: LiteratureHitRef = {
      workId: 'a',
      passages: [{ gen: 1, part: 0, start: 0, end: 9 }],
      kind: 'exact'
    }
    searcher = { exact: async () => [hit], complete, incomplete: () => new Set() }
  }

  const context = (): AiToolContext => {
    const reader = new AiReadService(db)
    return {
      client: 'claude-desktop',
      setupComplete: () => true,
      connections,
      requests: new AiRequestService(() => {}),
      reader,
      literature: service,
      writer: new AiWriteService(db, reader, () => {}),
      accesses: new AiAccessRepository(db),
      flushEdits: async () => {}
    }
  }

  it('antwortet vor Ablauf der Frist mit der genauen Suche', async () => {
    addWork(db, 'a', ['Ankerwort'])
    link('a')
    fake(() => new Promise(() => {}))
    vi.useFakeTimers()
    let text: string | null = null
    for (let i = 0; i < 2; i++) {
      void callAiTool(context(), 'literatur_durchsuchen', { suchtext: 'Ankerwort' }).then(
        (answer) => (text = answer.text)
      )
    }
    await vi.advanceTimersByTimeAsync(AI_SEARCH_WAIT_MS)
    expect(text).toContain('Die Suche nach Bedeutung startet noch')
    expect(text).toContain('- Stelle 0, Wortlaut: Ankerwort')
  })

  it('das Warten auf den Entscheid zählt in die Frist', async () => {
    addWork(db, 'a', ['Ankerwort'])
    link('a')
    fake(() => new Promise(() => {}))
    connections.remove('claude-desktop')
    vi.useFakeTimers()
    const open = context()
    let text: string | null = null
    void callAiTool(open, 'literatur_durchsuchen', { suchtext: 'Ankerwort' }).then(
      (answer) => (text = answer.text)
    )
    await vi.advanceTimersByTimeAsync(30_000)
    const [request] = (open.requests as AiRequestService).list()
    connections.accept(request.client, 'Neu', [{ dossierId: dossier.id, right: 'read' }])
    ;(open.requests as AiRequestService).settle(request.id, 'accepted')
    await vi.advanceTimersByTimeAsync(AI_SEARCH_WAIT_MS - 30_000)
    expect(text).toContain('Die Suche nach Bedeutung startet noch')
  })

  it.each(['entfernt', 'entzogen'])(
    'Werk während der Suche %s: kein Text geht hinaus',
    async (how) => {
      addWork(db, 'a', ['Ankerwort'])
      link('a')
      fake(async () => {
        if (how === 'entfernt') works.markDeleting('a')
        else connections.setRights(connectionId, [])
        return {
          hits: [{ workId: 'a', passages: [{ gen: 1, part: 0, start: 0, end: 9 }], kind: 'exact' }],
          semantic: 'complete'
        }
      })
      const answer = await callAiTool(context(), 'literatur_durchsuchen', { suchtext: 'Anker' })
      expect(answer.text).toBe(AI_TOOL_TEXTS.nothingToSearchLiterature)
      expect(answer.text).not.toContain('Ankerwort')
    }
  )
})
