// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

vi.mock('electron', () => ({ app: {}, BrowserWindow: { getAllWindows: () => [] } }))

import { AI_TOOL_HANDLERS, AI_TOOL_TEXTS, callAiTool, type AiToolContext } from '../aiTools'
import { AiConnectionService } from '../AiConnectionService'
import { AiReadService } from '../AiReadService'
import { AiRequestService } from '../AiRequestService'
import { AiWriteService } from '../AiWriteService'
import { AiLiteratureService } from '../AiLiteratureService'
import { LiteratureSearch } from '../../search/LiteratureSearch'
import { DossierService } from '../../services/DossierService'
import { AiAccessRepository } from '../../db/repositories/AiAccessRepository'
import { NoteRepository } from '../../db/repositories/NoteRepository'
import { SessionRepository } from '../../db/repositories/SessionRepository'
import { SessionDossierRepository } from '../../db/repositories/SessionDossierRepository'
import { applyTestSchema } from '../../db/__tests__/test-utils'
import { LiteratureLinkRepository } from '../../db/repositories/LiteratureLinkRepository'
import { addWork } from '../../search/__tests__/literatureHelpers'
import { indexLiterature } from '../../search/__tests__/literatureIndexing'
import type { AiAccess, AiAccessObjects } from '../../../shared/types/AiAccess'

const MARKER = 'Geheimwort'

describe('Zugriffsprotokoll der Werkzeuge (#266)', () => {
  let db: Database.Database
  let dir: string
  let sessions: SessionRepository
  let connections: AiConnectionService
  let requests: AiRequestService
  let accesses: AiAccessRepository
  let reader: AiReadService
  let connectionId: string
  let count: number
  let first: { id: string; publicId: string }
  let second: { id: string; publicId: string }
  let readOnly: { id: string; publicId: string }

  function createDossier(lastName: string): { id: string; publicId: string } {
    const created = new DossierService(db).create({ firstName: 'Anna', lastName })
    if (!created.ok) throw new Error(created.reason)
    return created.dossier
  }

  function addEntry(
    options: { to?: string[]; path?: string; summary?: string; createdAt?: string } = {}
  ): { id: string; path: string } {
    const session = sessions.create({ title: `${MARKER} Titel`, type: 'audio' })
    const path = options.path ?? join(dir, `${++count}.json`)
    if (!options.path) {
      writeFileSync(
        path,
        JSON.stringify({
          type: 'doc',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: `Heute ${MARKER} traurig.` }] }
          ]
        })
      )
    }
    sessions.update(session.id, {
      status: 'review',
      anonymizedPath: path,
      summary: options.summary ?? `${MARKER} kurz.`,
      entityMap: {},
      wordCount: 3
    })
    for (const dossierId of options.to ?? [first.id]) {
      new SessionDossierRepository(db).assign(session.id, dossierId, new Date().toISOString())
    }
    return { id: session.id, path }
  }

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    dir = mkdtempSync(join(tmpdir(), 'ai-access-'))
    count = 0
    sessions = new SessionRepository(db)
    connections = new AiConnectionService(db)
    requests = new AiRequestService(() => {})
    accesses = new AiAccessRepository(db)
    reader = new AiReadService(db)
    first = createDossier('Erste')
    second = createDossier('Zweite')
    readOnly = createDossier('Lesen')
    const accepted = connections.accept('claude-desktop', 'Praxis', [
      { dossierId: first.id, right: 'write' },
      { dossierId: second.id, right: 'write' },
      { dossierId: readOnly.id, right: 'read' }
    ])
    if (!accepted.ok) throw new Error(accepted.reason)
    connectionId = accepted.connection.id
  })

  afterEach(() => {
    requests.clear()
    db.close()
    rmSync(dir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  const context = (): AiToolContext => ({
    client: 'claude-desktop',
    setupComplete: () => true,
    connections,
    requests,
    reader,
    literature: new AiLiteratureService(db, () => new LiteratureSearch({ db })),
    writer: new AiWriteService(db, reader, () => {}),
    accesses,
    flushEdits: async () => {}
  })

  const log = (): AiAccess[] => accesses.page(connectionId, null).accesses.reverse()
  const noteIds = (): string[] => db.prepare('SELECT id FROM notes').pluck().all() as string[]
  const sorted = (objects: AiAccessObjects): AiAccessObjects =>
    Object.fromEntries(Object.entries(objects).map(([key, ids]) => [key, [...ids].sort()]))

  /** Ein Aufruf schreibt genau eine Zeile. */
  async function run(
    tool: string,
    args: Record<string, unknown>,
    objects: AiAccessObjects,
    changed = false
  ): Promise<{ text: string; isError: boolean }> {
    const before = log().length
    const result = await callAiTool(context(), tool, args)
    const rows = log()
    expect(rows).toHaveLength(before + 1)
    const row = rows.at(-1)!
    expect({ tool: row.tool, objects: sorted(row.objects), changed: row.changed }).toEqual({
      tool,
      objects: sorted(objects),
      changed
    })
    return result
  }

  interface Fixture {
    entry: { id: string; path: string }
    note: string
  }
  type Case = (f: Fixture) => {
    args: Record<string, unknown>
    objects: () => AiAccessObjects
    changed?: boolean
  }

  const standOf = (id: string): string => {
    const item = reader.notes(connectionId, first.publicId, 1)!.items.find((n) => n.id === id)
    return item?.readable ? item.stand : ''
  }

  /** Ein verknüpftes Werk, für die Suche aufbereitet. */
  async function addLinkedWork(text = `${MARKER} traurig im Werk.`): Promise<void> {
    addWork(db, 'werk', [text])
    db.prepare("INSERT INTO literature_toc VALUES ('werk', 1, 0, 1, 'Kapitel', 0, 0)").run()
    new LiteratureLinkRepository(db).link('werk', { kind: 'dossier', id: first.id })
    await indexLiterature(db)
  }

  const CASES: Record<string, Case> = {
    literatur_auflisten: () => ({
      args: { dossier_id: first.publicId },
      objects: () => ({ dossiers: [first.publicId], workInfos: ['werk'] })
    }),
    literatur_inhaltsverzeichnis: () => ({
      args: { werk_id: 'werk' },
      objects: () => ({ works: ['werk'] })
    }),
    literatur_lesen: () => ({
      args: { werk_id: 'werk' },
      objects: () => ({ works: ['werk'] })
    }),
    literatur_durchsuchen: () => ({
      args: { suchtext: 'traurig', dossier_id: first.publicId },
      objects: () => ({ dossiers: [first.publicId], works: ['werk'] })
    }),
    verbindung_anfragen: () => ({ args: {}, objects: () => ({}) }),
    dossiers_auflisten: () => ({
      args: {},
      objects: () => ({ dossiers: [first.publicId, second.publicId, readOnly.publicId] })
    }),
    stammdaten_lesen: () => ({
      args: { dossier_id: first.publicId },
      objects: () => ({ dossiers: [first.publicId] })
    }),
    eintraege_auflisten: ({ entry }) => ({
      args: { dossier_id: first.publicId },
      objects: () => ({ dossiers: [first.publicId], entries: [entry.id] })
    }),
    eintrag_lesen: ({ entry }) => ({
      args: { eintrag_id: entry.id },
      objects: () => ({ entries: [entry.id], dossiers: [first.publicId] })
    }),
    eintraege_durchsuchen: ({ entry }) => ({
      args: { suchtext: 'traurig' },
      objects: () => ({ entries: [entry.id], dossiers: [first.publicId] })
    }),
    notizen_lesen: ({ note }) => ({
      args: { dossier_id: first.publicId },
      objects: () => ({ dossiers: [first.publicId], notes: [note] })
    }),
    notiz_aendern: ({ note }) => ({
      args: { notiz_id: note, stand: standOf(note), text: `${MARKER} neu` },
      objects: () => ({ notes: [note] }),
      changed: true
    }),
    eintrag_aendern: ({ entry }) => ({
      args: { eintrag_id: entry.id, titel: 'Neu' },
      objects: () => ({ entries: [entry.id] }),
      changed: true
    }),
    eintrag_zuordnen: ({ entry }) => ({
      args: { eintrag_id: entry.id, dossier_id: second.publicId },
      objects: () => ({ entries: [entry.id], dossiers: [second.publicId] }),
      changed: true
    }),
    zuordnung_loesen: ({ entry }) => ({
      args: { eintrag_id: entry.id, dossier_id: second.publicId },
      objects: () => ({ entries: [entry.id], dossiers: [second.publicId] })
    }),
    notiz_ablegen: ({ entry, note }) => ({
      args: { text: 'Neu', eintrag_ids: [entry.id], dossier_ids: [first.publicId] },
      objects: () => ({
        entries: [entry.id],
        dossiers: [first.publicId],
        notes: noteIds().filter((id) => id !== note)
      }),
      changed: true
    })
  }

  it('die Tabelle deckt jedes Werkzeug ab', () => {
    expect(Object.keys(CASES).sort()).toEqual(Object.keys(AI_TOOL_HANDLERS).sort())
  })

  it.each(Object.keys(CASES))('%s', async (tool) => {
    await addLinkedWork()
    const entry = addEntry()
    new NoteRepository(db).insert('note-0', `${MARKER} Notiz`, [first.id], [entry.id], {
      unchecked: false
    })
    const { args, objects, changed = false } = CASES[tool]({ entry, note: 'note-0' })
    let text: string
    if (tool === 'verbindung_anfragen') {
      const answer = callAiTool(context(), tool, args)
      requests.settle(requests.list()[0].id, 'accepted')
      text = (await answer).text
      expect(log()).toMatchObject([{ tool, objects: {}, changed: false }])
    } else {
      // `objects` erst nach dem Aufruf auswerten: die Notiz-ID entsteht dabei
      const result = await callAiTool(context(), tool, args)
      text = result.text
      expect(result.isError).toBe(false)
      expect(log()).toHaveLength(1)
      expect(sorted(log()[0].objects)).toEqual(sorted(objects()))
      expect(log()[0]).toMatchObject({ tool, changed })
    }
    // Gegenprobe: jede genannte ID steht im Protokoll
    const logged = JSON.stringify(log())
    for (const id of [entry.id, first.publicId, second.publicId, readOnly.publicId]) {
      if (text.includes(id)) expect(logged).toContain(id)
    }
  })

  it('Liste: nur die Einträge der Seite; zweite und fehlende Seite, leeres Dossier', async () => {
    const ids = Array.from({ length: 30 }, () => addEntry().id)
    const args = { dossier_id: first.publicId }
    const listed = async (seite: number): Promise<string[]> => {
      const { text } = await callAiTool(context(), 'eintraege_auflisten', { ...args, seite })
      const row = log().at(-1)!
      const shown = ids.filter((id) => text.includes(id))
      expect([...(row.objects.entries ?? [])].sort()).toEqual(shown.sort())
      return shown
    }
    const one = await listed(1)
    const two = await listed(2)
    expect(two.length).toBeGreaterThan(0)
    expect(one.length).toBeLessThan(ids.length)
    await run('eintraege_auflisten', { ...args, seite: 99 }, { dossiers: [first.publicId] })
    await run(
      'eintraege_auflisten',
      { dossier_id: second.publicId },
      { dossiers: [second.publicId] }
    )
  })

  it('nicht lesbare Einträge und fehlende Seiten', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = addEntry({ path: join(dir, 'fehlt.json') })
    await run(
      'eintraege_auflisten',
      { dossier_id: first.publicId },
      { dossiers: [first.publicId], entries: [broken.id] }
    )
    await run('eintrag_lesen', { eintrag_id: broken.id }, { entries: [broken.id] })
    const { id } = addEntry()
    await run('eintrag_lesen', { eintrag_id: id, seite: 9 }, { entries: [id] })
  })

  it('Suche: ohne Treffer, im Dossier, leer und mit verlorener Fortsetzung', async () => {
    await run('eintraege_durchsuchen', { suchtext: 'nirgends' }, {})
    const scope = { dossiers: [first.publicId] }
    const inFirst = { suchtext: 'nirgends', dossier_id: first.publicId }
    await run('eintraege_durchsuchen', inFirst, scope)
    const { id } = addEntry()
    await run('eintraege_durchsuchen', inFirst, scope)
    await run(
      'eintraege_durchsuchen',
      { suchtext: 'traurig', dossier_id: first.publicId },
      { entries: [id], dossiers: [first.publicId] }
    )
    await run('eintraege_durchsuchen', { ...inFirst, fortsetzung: 'weg' }, scope)
    await run('eintraege_durchsuchen', { suchtext: 'traurig', dossier_id: 'ZZZZ-ZZZZ' }, {})
  })

  it('Notizen: zurückgehaltener Text, keine Notiz, fehlende Seite', async () => {
    const { id } = addEntry()
    const scope = { dossiers: [first.publicId] }
    const args = { dossier_id: first.publicId }
    await run('notizen_lesen', args, scope)
    addEntry({ path: join(dir, 'fehlt.json') })
    new NoteRepository(db).insert('n1', 'x', [first.id], [id], { unchecked: false })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await run('notizen_lesen', args, { ...scope, notes: ['n1'] })
    await run('notizen_lesen', { ...args, seite: 9 }, scope)
    await run('notiz_aendern', { notiz_id: 'n1', stand: '1', text: 'y' }, { notes: ['n1'] })
    await run('notiz_aendern', { notiz_id: MARKER, stand: '1', text: 'y' }, {})
  })

  it('Ablehnungen', async () => {
    const hidden = createDossier('Verborgen')
    const foreign = addEntry({ to: [hidden.id] })
    const locked = addEntry({ to: [readOnly.id] })
    const { id } = addEntry()
    await run('stammdaten_lesen', { dossier_id: hidden.publicId }, {})
    await run('eintrag_lesen', { eintrag_id: foreign.id }, {})
    await run('notizen_lesen', { dossier_id: hidden.publicId }, {})
    await run('eintrag_aendern', { eintrag_id: foreign.id, titel: 'x' }, {})
    await run('eintrag_aendern', { eintrag_id: locked.id, titel: 'x' }, { entries: [locked.id] })
    await run(
      'eintrag_aendern',
      { eintrag_id: id, korrekturen: [{ alt: 'fehlt', neu: 'x' }] },
      { entries: [id] }
    )
    await run('eintrag_zuordnen', { eintrag_id: foreign.id, dossier_id: first.publicId }, {})
    await run('eintrag_zuordnen', { eintrag_id: id, dossier_id: hidden.publicId }, {})
    await run(
      'eintrag_zuordnen',
      { eintrag_id: id, dossier_id: readOnly.publicId },
      { entries: [id], dossiers: [readOnly.publicId] }
    )
    await run('notiz_ablegen', { text: 'x', eintrag_ids: [id, foreign.id] }, {})
    await run('notiz_ablegen', { text: 'x', eintrag_ids: [locked.id] }, { entries: [locked.id] })
    await run('notiz_ablegen', { text: ' ', eintrag_ids: [id] }, { entries: [id] })
    await run('eintrag_lesen', { falsch: 1 }, {})
  })

  it('eine Ausnahme und eine fehlende Einrichtung stehen ohne Objekte im Protokoll', async () => {
    const broken = { ...context(), setupComplete: () => false }
    await callAiTool(broken, 'dossiers_auflisten', {})
    vi.spyOn(reader, 'masterData').mockImplementation(() => {
      throw new Error('kaputt')
    })
    await expect(
      callAiTool(context(), 'stammdaten_lesen', { dossier_id: first.publicId })
    ).rejects.toThrow('kaputt')
    expect(log()).toMatchObject([
      { tool: 'dossiers_auflisten', objects: {} },
      { tool: 'stammdaten_lesen', objects: {} }
    ])
  })

  it('ohne Verbindung und bei unbekanntem Werkzeug keine Zeile', async () => {
    await callAiTool(context(), `${MARKER}_werkzeug`, {})
    await callAiTool({ ...context(), client: 'claude-code', setupComplete: () => false }, 'x', {})
    await callAiTool(
      { ...context(), client: 'claude-code', setupComplete: () => false },
      'dossiers_auflisten',
      {}
    )
    expect(db.prepare('SELECT COUNT(*) FROM ai_accesses').pluck().get()).toBe(0)
  })

  it('lässt sich nichts protokollieren, gibt es weder Inhalt noch Änderung', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const entry = addEntry()
    const state = (): string =>
      JSON.stringify([
        db.prepare('SELECT * FROM sessions').all(),
        db.prepare('SELECT * FROM session_dossiers').all(),
        db.prepare('SELECT * FROM notes').all()
      ]) + readFileSync(entry.path, 'utf-8')
    const before = state()
    vi.spyOn(accesses, 'add').mockImplementation(() => {
      throw new Error('voll')
    })
    const calls: [string, Record<string, unknown>][] = [
      ['eintrag_lesen', { eintrag_id: entry.id }],
      ['eintrag_aendern', { eintrag_id: entry.id, korrekturen: [{ alt: 'traurig', neu: 'x' }] }],
      ['eintrag_zuordnen', { eintrag_id: entry.id, dossier_id: second.publicId }],
      ['notiz_ablegen', { text: 'x', eintrag_ids: [entry.id] }]
    ]
    for (const [tool, args] of calls) {
      await expect(callAiTool(context(), tool, args)).rejects.toThrow('voll')
    }
    expect(state()).toBe(before)
  })

  it('ohne Verbindung beim Protokollieren geht kein Inhalt hinaus', async () => {
    const { id } = addEntry()
    let calls = 0
    const find = connections.findByClient.bind(connections)
    const result = await callAiTool(
      {
        ...context(),
        connections: {
          findByClient: (client) => (++calls === 1 ? find(client) : null),
          dossierAccess: (client) => connections.dossierAccess(client)
        }
      },
      'eintrag_lesen',
      { eintrag_id: id }
    )
    expect(result).toEqual({ text: AI_TOOL_TEXTS.withdrawn, isError: true })
  })

  it('Fachliteratur: «works» nur, wenn Text hinausging (#284 AK 7)', async () => {
    await addLinkedWork()
    const info = { workInfos: ['werk'] }
    await run('literatur_lesen', { werk_id: 'werk', stand: '99' }, info)
    await run('literatur_lesen', { werk_id: 'werk', teil: 9 }, info)
    await run('literatur_lesen', { werk_id: MARKER }, {})
    await run('literatur_durchsuchen', { suchtext: 'nirgends', werk_id: 'werk' }, info)
    await run('literatur_durchsuchen', { suchtext: 'nirgends' }, {})
    await run(
      'literatur_durchsuchen',
      { suchtext: 'traurig', werk_id: 'werk' },
      { works: ['werk'] }
    )
    await run(
      'literatur_auflisten',
      { dossier_id: second.publicId },
      { dossiers: [second.publicId] }
    )
  })

  it('hält keinen Wortlaut und keine Angaben der KI-Anwendung fest (PC 1)', async () => {
    await addLinkedWork()
    const consoles = (['log', 'warn', 'error', 'info'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {})
    )
    const { id } = addEntry()
    const text = `${MARKER} x`
    const calls: [string, Record<string, unknown>][] = [
      ['eintraege_durchsuchen', { suchtext: MARKER }],
      ['eintrag_lesen', { eintrag_id: id }],
      ['eintrag_aendern', { eintrag_id: id, titel: text, zusammenfassung: text }],
      ['eintrag_aendern', { eintrag_id: id, korrekturen: [{ alt: MARKER, neu: text }] }],
      ['notiz_ablegen', { text, eintrag_ids: [id] }],
      ['notizen_lesen', { dossier_id: first.publicId }],
      ['notiz_aendern', { notiz_id: MARKER, stand: MARKER, text }],
      ['stammdaten_lesen', { dossier_id: MARKER }],
      ['eintrag_lesen', { eintrag_id: MARKER }],
      ['eintrag_zuordnen', { eintrag_id: id, dossier_id: MARKER }],
      ['notiz_ablegen', { text, eintrag_ids: [MARKER] }],
      ['literatur_lesen', { werk_id: 'werk' }],
      ['literatur_lesen', { werk_id: MARKER, stand: MARKER }],
      ['literatur_durchsuchen', { suchtext: MARKER }],
      [MARKER, {}]
    ]
    for (const [tool, args] of calls) await callAiTool(context(), tool, args)
    const stored = JSON.stringify(db.prepare('SELECT * FROM ai_accesses').all())
    expect(log()).toHaveLength(calls.length - 1)
    expect(stored.toLowerCase()).not.toContain(MARKER.toLowerCase())
    const printed = JSON.stringify(consoles.map((spy) => spy.mock.calls))
    expect(printed.toLowerCase()).not.toContain(MARKER.toLowerCase())
  })
})
