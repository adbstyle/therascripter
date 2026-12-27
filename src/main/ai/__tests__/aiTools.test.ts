// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import Database from 'better-sqlite3'
import type { z } from 'zod'
import tools from '../../../shared/ai/tools.json'
import {
  AI_TOOL_HANDLERS,
  AI_TOOL_TEXTS,
  callAiTool,
  DECISION_WAIT_MS,
  type AiToolContext,
  type AiToolResult
} from '../aiTools'
import { AiAccessRepository } from '../../db/repositories/AiAccessRepository'
import { AiConnectionService } from '../AiConnectionService'
import { AiReadService } from '../AiReadService'
import { AiRequestService, DECLINE_COOLDOWN_MS } from '../AiRequestService'
import { AiWriteService } from '../AiWriteService'
import { AiLiteratureService } from '../AiLiteratureService'
import { LiteratureSearch } from '../../search/LiteratureSearch'
import { NoteService } from '../../services/NoteService'
import { DossierService } from '../../services/DossierService'
import { SessionRepository } from '../../db/repositories/SessionRepository'
import { SessionDossierRepository } from '../../db/repositories/SessionDossierRepository'
import { applyTestSchema } from '../../db/__tests__/test-utils'

describe('tools.json und Handler', () => {
  it('decken sich', () => {
    expect(tools.tools.map((t) => t.name).sort()).toEqual(Object.keys(AI_TOOL_HANDLERS).sort())
  })

  it('die zwei Verbindungs-Werkzeuge nehmen keine Angaben entgegen', () => {
    for (const tool of tools.tools.slice(0, 2)) {
      expect(tool.inputSchema).toEqual({
        type: 'object',
        properties: {},
        additionalProperties: false
      })
    }
  })

  it('JSON-Schema und Zod nennen dieselben Felder und Pflichtfelder', () => {
    for (const tool of tools.tools) {
      const shape = (AI_TOOL_HANDLERS[tool.name].args as z.ZodObject).shape
      const fields = Object.keys(shape)
      const required = fields.filter(
        (key) => !(shape[key] as z.ZodType).safeParse(undefined).success
      )
      const schema = tool.inputSchema as { properties: object; required?: string[] }
      expect(Object.keys(schema.properties)).toEqual(fields)
      expect(schema.required ?? []).toEqual(required)
    }
  })
})

describe('AI-Werkzeuge', () => {
  let db: Database.Database
  let connections: AiConnectionService
  let requests: AiRequestService
  let newRequests: ReturnType<typeof vi.fn<() => void>>
  let ready: boolean
  let dossier: { id: string; publicId: string }

  let reader: AiReadService
  let onSaved: ReturnType<typeof vi.fn<(sessionId: string) => void>>
  let flush: () => Promise<void>

  beforeEach(() => {
    vi.useFakeTimers()
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    connections = new AiConnectionService(db)
    reader = new AiReadService(db)
    onSaved = vi.fn()
    flush = async () => {}
    newRequests = vi.fn<() => void>()
    requests = new AiRequestService(newRequests)
    ready = true
    const created = new DossierService(db).create({ firstName: 'Annelise', lastName: 'Zumsteg' })
    if (!created.ok) throw new Error(created.reason)
    dossier = created.dossier
  })

  afterEach(() => {
    vi.useRealTimers()
    db.close()
  })

  const context = (): AiToolContext => ({
    client: 'claude-desktop',
    setupComplete: () => ready,
    connections,
    requests,
    reader,
    literature: new AiLiteratureService(db, () => new LiteratureSearch({ db })),
    writer: new AiWriteService(db, reader, onSaved),
    accesses: new AiAccessRepository(db),
    flushEdits: () => flush()
  })
  const call = (tool: string, args: Record<string, unknown> = {}): Promise<AiToolResult> =>
    callAiTool(context(), tool, args)

  const accept = (right: 'read' | 'write' | null = 'read'): void => {
    const [request] = requests.list()
    connections.accept(request.client, 'Praxis', right ? [{ dossierId: dossier.id, right }] : [])
    requests.settle(request.id, 'accepted')
  }
  const decline = (): void => {
    requests.settle(requests.list()[0].id, 'declined')
  }

  it('unbekannte Werkzeuge, auch mit Namen aus Object', async () => {
    for (const name of ['x', 'constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      expect(await call(name)).toEqual({ text: AI_TOOL_TEXTS.unknownTool, isError: true })
    }
    expect(newRequests).not.toHaveBeenCalled()
  })

  it('Angaben werden abgewiesen', async () => {
    expect(await call('dossiers_auflisten', { dossier: 'x' })).toEqual({
      text: AI_TOOL_TEXTS.unexpectedArguments,
      isError: true
    })
    expect(newRequests).not.toHaveBeenCalled()
  })

  it.each(['verbindung_anfragen', 'dossiers_auflisten'])(
    '%s: vor Ende der Ersteinrichtung keine Anfrage',
    async (tool) => {
      ready = false
      expect(await call(tool)).toEqual({ text: AI_TOOL_TEXTS.notSetUp, isError: true })
      expect(requests.list()).toEqual([])
    }
  )

  it('verbindung_anfragen wartet auf den Entscheid', async () => {
    const answer = call('verbindung_anfragen')
    expect(requests.list()).toHaveLength(1)
    accept('write')
    const result = await answer
    expect(result.isError).toBe(false)
    expect(result.text).toContain('Lesbare Patientendossiers: 1, davon auch änderbar: 1')
  })

  it('verbindung_anfragen fragt auch bei bestehender Verbindung', async () => {
    connections.accept('claude-desktop', 'Praxis', [])
    const answer = call('verbindung_anfragen')
    expect(newRequests).toHaveBeenCalledTimes(1)
    decline()
    expect(await answer).toEqual({ text: AI_TOOL_TEXTS.declined, isError: true })
  })

  it('nach 45 s ohne Entscheid bleibt die Anfrage offen', async () => {
    let result: AiToolResult | null = null
    void call('verbindung_anfragen').then((r) => (result = r))
    await vi.advanceTimersByTimeAsync(DECISION_WAIT_MS - 1)
    expect(result).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    expect(result).toEqual({ text: AI_TOOL_TEXTS.pending, isError: false })
    expect(requests.list()).toHaveLength(1)
  })

  it('mehrere Aufrufe hängen sich an dieselbe Anfrage', async () => {
    const first = call('verbindung_anfragen')
    const { id, requestedAt } = requests.list()[0]
    await vi.advanceTimersByTimeAsync(1000)
    const second = call('dossiers_auflisten')
    expect(requests.list()).toHaveLength(1)
    expect(requests.list()[0].id).toBe(id)
    // Jedes Anfragen meldet sich wieder (PC 5), mit neuem Zeitpunkt
    expect(newRequests).toHaveBeenCalledTimes(2)
    expect(requests.list()[0].requestedAt > requestedAt).toBe(true)
    accept()
    expect((await first).isError).toBe(false)
    expect((await second).text).toContain(dossier.publicId)
  })

  it('dossiers_auflisten ohne Verbindung fragt und liefert nach dem Annehmen', async () => {
    const answer = call('dossiers_auflisten')
    accept('read')
    expect(await answer).toEqual({
      text: `Diese Verbindung hat Zugriff auf diese Dossier-IDs:\n- ${dossier.publicId}: lesen`,
      isError: false
    })
  })

  it('nennt weder Namen noch interne IDs', async () => {
    connections.accept('claude-desktop', 'Praxis', [{ dossierId: dossier.id, right: 'write' }])
    const { text } = await call('dossiers_auflisten')
    expect(text).toContain(`${dossier.publicId}: lesen und schreiben`)
    expect(text).not.toContain('Annelise')
    expect(text).not.toContain('Zumsteg')
    expect(text).not.toContain(dossier.id)
    expect(newRequests).not.toHaveBeenCalled()
  })

  it('liest die Rechte bei jedem Aufruf frisch (PC 1)', async () => {
    connections.accept('claude-desktop', 'Praxis', [{ dossierId: dossier.id, right: 'read' }])
    expect((await call('dossiers_auflisten')).text).toContain(dossier.publicId)
    connections.accept('claude-desktop', 'Praxis', [])
    expect(await call('dossiers_auflisten')).toEqual({
      text: AI_TOOL_TEXTS.noDossiers,
      isError: false
    })
    connections.remove('claude-desktop')
    const again = call('dossiers_auflisten')
    expect(requests.list()).toHaveLength(1)
    decline()
    expect((await again).text).toBe(AI_TOOL_TEXTS.declined)
  })

  it('die Verbindung einer anderen KI-Anwendung gilt nicht', async () => {
    connections.accept('claude-code', 'Code', [{ dossierId: dossier.id, right: 'write' }])
    const answer = call('dossiers_auflisten')
    expect(requests.list().map((r) => r.client)).toEqual(['claude-desktop'])
    decline()
    expect((await answer).text).not.toContain(dossier.publicId)
  })

  it('nach einer Ablehnung 60 s lang keine neue Anfrage durch Zugriffe', async () => {
    const first = call('dossiers_auflisten')
    decline()
    await first
    newRequests.mockClear()

    await vi.advanceTimersByTimeAsync(DECLINE_COOLDOWN_MS - 1)
    expect(await call('dossiers_auflisten')).toEqual({
      text: AI_TOOL_TEXTS.declined,
      isError: true
    })
    expect(newRequests).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    void call('dossiers_auflisten')
    expect(newRequests).toHaveBeenCalledTimes(1)
  })

  it('verbindung_anfragen fragt auch in dieser Zeit; Zugriffe hängen sich dann an', async () => {
    const first = call('dossiers_auflisten')
    decline()
    await first
    const connect = call('verbindung_anfragen')
    const list = call('dossiers_auflisten')
    expect(requests.list()).toHaveLength(1)
    accept()
    expect((await connect).isError).toBe(false)
    expect((await list).text).toContain(dossier.publicId)
  })

  it('eine abgelehnte Rechte-Änderung lässt die bestehende Verbindung nutzbar', async () => {
    connections.accept('claude-desktop', 'Praxis', [{ dossierId: dossier.id, right: 'read' }])
    const change = call('verbindung_anfragen')
    decline()
    await change
    expect((await call('dossiers_auflisten')).text).toContain(dossier.publicId)
  })

  it('eine verworfene Anfrage liefert nichts', async () => {
    const answer = call('dossiers_auflisten')
    requests.clear()
    expect(await answer).toEqual({ text: AI_TOOL_TEXTS.withdrawn, isError: true })
  })

  it('Annehmen, das die Verbindung nicht (mehr) hinterlässt, liefert nichts', async () => {
    const answer = call('dossiers_auflisten')
    requests.settle(requests.list()[0].id, 'accepted')
    expect(await answer).toEqual({ text: AI_TOOL_TEXTS.withdrawn, isError: true })
  })

  const READING = [
    ['stammdaten_lesen', 'dossier_id'],
    ['eintraege_auflisten', 'dossier_id'],
    ['eintrag_lesen', 'eintrag_id']
  ]

  it.each(READING)('%s: ungültige Angaben öffnen nie eine Anfrage', async (tool, field) => {
    for (const args of [{}, { [field]: '' }, { [field]: 1 }, { [field]: 'x', mehr: 1 }]) {
      expect(await call(tool, args)).toEqual({
        text: AI_TOOL_TEXTS.invalidArguments,
        isError: true
      })
    }
    expect(newRequests).not.toHaveBeenCalled()
  })

  it('unbekannte und verbotene Dossiers antworten wortgleich', async () => {
    connections.accept('claude-desktop', 'Praxis', [])
    for (const tool of ['stammdaten_lesen', 'eintraege_auflisten']) {
      const forbidden = await call(tool, { dossier_id: dossier.publicId })
      expect(forbidden).toEqual({ text: AI_TOOL_TEXTS.dossierNotFound, isError: true })
      expect(await call(tool, { dossier_id: 'ZZZZ-ZZZZ' })).toEqual(forbidden)
    }
    expect(await call('eintrag_lesen', { eintrag_id: 'nix' })).toEqual({
      text: AI_TOOL_TEXTS.entryNotFound,
      isError: true
    })
  })

  it('liest mit Recht; die Dossier-ID darf klein geschrieben sein', async () => {
    accept0()
    const result = await call('stammdaten_lesen', {
      dossier_id: ` ${dossier.publicId.toLowerCase()} `
    })
    expect(result.isError).toBe(false)
    expect(result.text).toContain(`Patientendossier ${dossier.publicId}`)
    expect(await call('eintraege_auflisten', { dossier_id: dossier.publicId })).toEqual({
      text: AI_TOOL_TEXTS.noEntries,
      isError: false
    })
  })

  it('ein Entzug gilt für den nächsten Aufruf', async () => {
    accept0()
    const args = { dossier_id: dossier.publicId }
    expect((await call('stammdaten_lesen', args)).isError).toBe(false)
    connections.accept('claude-desktop', 'Praxis', [])
    expect((await call('stammdaten_lesen', args)).text).toBe(AI_TOOL_TEXTS.dossierNotFound)
  })

  it('ohne Verbindung fragt das Lesen; gegeben wird nur, was angenommen wurde', async () => {
    const answer = call('stammdaten_lesen', { dossier_id: dossier.publicId })
    expect(newRequests).toHaveBeenCalledTimes(1)
    accept(null)
    expect((await answer).text).toBe(AI_TOOL_TEXTS.dossierNotFound)
  })

  it('Suche: ungültige Angaben öffnen nie eine Anfrage', async () => {
    for (const args of [
      {},
      { suchtext: '' },
      { suchtext: 'a' },
      { suchtext: '--' },
      { suchtext: 1 },
      { suchtext: 'x'.repeat(201) },
      { suchtext: 'Angst', dossier_id: '' },
      { suchtext: 'Angst', fortsetzung: '' },
      { suchtext: 'Angst', mehr: 1 }
    ]) {
      expect(await call('eintraege_durchsuchen', args)).toEqual({
        text: AI_TOOL_TEXTS.invalidSearch,
        isError: true
      })
    }
    expect(newRequests).not.toHaveBeenCalled()
  })

  it('Suche: verbotene Dossiers wortgleich; ohne Einträge; verschwundene Fortsetzung', async () => {
    connections.accept('claude-desktop', 'Praxis', [])
    for (const dossier_id of [dossier.publicId, 'ZZZZ-ZZZZ']) {
      expect(await call('eintraege_durchsuchen', { suchtext: 'Angst', dossier_id })).toEqual({
        text: AI_TOOL_TEXTS.dossierNotFound,
        isError: true
      })
    }
    expect(await call('eintraege_durchsuchen', { suchtext: 'Angst' })).toEqual({
      text: AI_TOOL_TEXTS.nothingToSearch,
      isError: false
    })
    accept0()
    expect(
      await call('eintraege_durchsuchen', { suchtext: 'Angst', dossier_id: dossier.publicId })
    ).toEqual({ text: AI_TOOL_TEXTS.noEntries, isError: false })
    expect(await call('eintraege_durchsuchen', { suchtext: 'Angst', fortsetzung: 'weg' })).toEqual({
      text: AI_TOOL_TEXTS.searchCursorGone,
      isError: true
    })
  })

  it.each([
    ['gelöscht', (): void => {}],
    ['neu angenommen', (): void => accept0()]
  ])('Suche: Verbindung währenddessen %s', async (_name, again) => {
    accept0()
    const scan = reader.scan.bind(reader)
    vi.spyOn(reader, 'scan').mockImplementation(async (...args) => {
      const found = await scan(...args)
      connections.remove('claude-desktop')
      again()
      return found
    })
    expect(await call('eintraege_durchsuchen', { suchtext: 'Angst' })).toEqual({
      text: AI_TOOL_TEXTS.withdrawn,
      isError: true
    })
    expect(newRequests).not.toHaveBeenCalled()
  })

  describe('eintrag_aendern', () => {
    let dir: string
    let entry: string

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'ai-change-'))
      const sessions = new SessionRepository(db)
      entry = sessions.create({ title: 'Sitzung', type: 'audio' }).id
      const path = join(dir, 'doc.json')
      writeFileSync(
        path,
        JSON.stringify({
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Ein Hauss. Ja ja.' }] }]
        })
      )
      sessions.update(entry, { status: 'review', anonymizedPath: path })
      new SessionDossierRepository(db).assign(entry, dossier.id, new Date().toISOString())
    })

    afterEach(() => rmSync(dir, { recursive: true, force: true }))

    const allow = (right: 'read' | 'write' = 'write'): void => {
      connections.accept('claude-desktop', 'Praxis', [{ dossierId: dossier.id, right }])
    }
    const change = (args: Record<string, unknown>): Promise<AiToolResult> =>
      call('eintrag_aendern', { eintrag_id: entry, ...args })

    it('speichert und sagt, was', async () => {
      allow()
      expect(
        await change({
          titel: 'Neu',
          zusammenfassung: 'Kurz.',
          korrekturen: [{ alt: 'Hauss', neu: 'Haus' }]
        })
      ).toEqual({
        text: 'Gespeichert: Titel, Zusammenfassung, 1 Korrektur im Transkript.',
        isError: false
      })
      expect(onSaved).toHaveBeenCalledWith(entry)
      expect(await change({ zusammenfassung: 'Kurz.' })).toEqual({
        text: AI_TOOL_TEXTS.unchanged,
        isError: false
      })
    })

    it.each([
      [{ korrekturen: [{ alt: 'x y', neu: '' }] }, AI_TOOL_TEXTS.textNotFound(1)],
      [
        {
          korrekturen: [
            { alt: 'ja', neu: 'so' },
            { alt: 'a', neu: 'o' }
          ]
        },
        'mehrmals'
      ],
      [{ korrekturen: [{ alt: 'Ja ja', neu: 'Ja\nja' }] }, AI_TOOL_TEXTS.structure(1)],
      [{ titel: '' }, AI_TOOL_TEXTS.empty],
      [{ titel: '[PERSON]' }, AI_TOOL_TEXTS.placeholder],
      [{ titel: 'x'.repeat(121) }, AI_TOOL_TEXTS.titleTooLong],
      [{ zusammenfassung: 'x'.repeat(2001) }, AI_TOOL_TEXTS.summaryTooLong]
    ])('lehnt %j ab', async (args, expected) => {
      allow()
      const result = await change(args)
      expect(result.isError).toBe(true)
      expect(result.text).toContain(expected)
      expect(onSaved).not.toHaveBeenCalled()
    })

    it.each([
      {},
      { titel: 1 },
      { titel: 'a\u0007' },
      { titel: '\ud800' },
      { korrekturen: [] },
      { korrekturen: [{ alt: '', neu: 'x' }] },
      { korrekturen: [{ alt: 'a' }] },
      { titel: 'a', mehr: 1 }
    ])('ungültige Angaben: %j', async (args) => {
      allow()
      expect(await change(args)).toEqual({ text: AI_TOOL_TEXTS.invalidChange, isError: true })
    })

    it('nur Leserecht und unbekannter Eintrag', async () => {
      allow('read')
      expect(await change({ titel: 'Neu' })).toEqual({
        text: AI_TOOL_TEXTS.readOnly,
        isError: true
      })
      expect(await call('eintrag_aendern', { eintrag_id: 'weg', titel: 'Neu' })).toEqual({
        text: AI_TOOL_TEXTS.changeNotFound,
        isError: true
      })
    })

    it.each([
      ['Recht entzogen', (): void => allow('read'), AI_TOOL_TEXTS.readOnly],
      [
        'Verbindung gelöscht',
        (): void => void connections.remove('claude-desktop'),
        AI_TOOL_TEXTS.withdrawn
      ]
    ])('während des Speicherns im Editor: %s', async (_name, during, expected) => {
      allow()
      flush = async () => during()
      expect(await change({ titel: 'Neu' })).toEqual({ text: expected, isError: true })
      expect(onSaved).not.toHaveBeenCalled()
    })
  })

  describe.each(['eintrag_zuordnen', 'zuordnung_loesen'])('%s', (tool) => {
    const assign = tool === 'eintrag_zuordnen'
    let entry: string
    let other: { id: string; publicId: string }
    let third: { id: string; publicId: string }

    beforeEach(() => {
      const service = new DossierService(db)
      const create = (firstName: string): { id: string; publicId: string } => {
        const created = service.create({ firstName, lastName: 'X' })
        if (!created.ok) throw new Error(created.reason)
        return created.dossier
      }
      other = create('Zwei')
      third = create('Drei')
      const sessions = new SessionRepository(db)
      entry = sessions.create({ title: 'Sitzung', type: 'audio' }).id
      sessions.update(entry, { status: 'review' })
      link(dossier.id)
      if (!assign) link(other.id)
    })

    afterEach(() => void vi.restoreAllMocks())

    const link = (dossierId: string): void => {
      new SessionDossierRepository(db).assign(entry, dossierId, new Date().toISOString())
    }
    const allow = (rights: Record<string, 'read' | 'write'>): void => {
      const list = Object.entries(rights).map(([dossierId, right]) => ({ dossierId, right }))
      connections.accept('claude-desktop', 'Praxis', list)
    }
    const allowAll = (): void => allow({ [dossier.id]: 'write', [other.id]: 'write' })
    const run = (args: Record<string, unknown> = {}): Promise<AiToolResult> =>
      call(tool, { eintrag_id: entry, dossier_id: other.publicId, ...args })
    const answer = (text: string, isError = true): AiToolResult => ({ text, isError })

    it('PC 1: geändert, danach nichts geändert; ID normalisiert; ohne flushEdits', async () => {
      allowAll()
      const flushed = vi.fn(async () => {})
      flush = flushed
      expect(await run({ dossier_id: ` ${other.publicId.toLowerCase()} ` })).toEqual(
        answer((assign ? AI_TOOL_TEXTS.assigned : AI_TOOL_TEXTS.unassigned)(other.publicId), false)
      )
      expect(await run()).toEqual(
        answer(
          (assign ? AI_TOOL_TEXTS.alreadyAssigned : AI_TOOL_TEXTS.notAssigned)(other.publicId),
          false
        )
      )
      expect(flushed).not.toHaveBeenCalled()
    })

    it('PC 1: unbekannter Eintrag und unbekanntes Dossier', async () => {
      allowAll()
      expect(await run({ eintrag_id: 'weg' })).toEqual(answer(AI_TOOL_TEXTS.assignEntryNotFound))
      expect(await run({ dossier_id: third.publicId })).toEqual(
        answer(AI_TOOL_TEXTS.assignDossierNotFound)
      )
    })

    it('PC 1: Dossier nur lesbar', async () => {
      allow({ [dossier.id]: 'write', [other.id]: 'read' })
      expect(await run()).toEqual(answer(AI_TOOL_TEXTS.dossierReadOnly))
    })

    it('PC 1: Regeln zu den bisherigen Dossiers', async () => {
      allow({ [dossier.id]: 'read', [other.id]: 'write' })
      expect(await run()).toEqual(
        answer(assign ? AI_TOOL_TEXTS.assignReadOnly : AI_TOOL_TEXTS.lastWritable)
      )
    })

    it('PC 1: Speicherfehler', async () => {
      allowAll()
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.spyOn(
        SessionDossierRepository.prototype,
        assign ? 'assign' : 'unassign'
      ).mockImplementation(() => {
        throw new Error('voll')
      })
      expect(await run()).toEqual(answer(AI_TOOL_TEXTS.assignFailed))
    })

    it('ungültige Angaben öffnen nie eine Anfrage', async () => {
      for (const args of [
        {},
        { eintrag_id: 'x' },
        { dossier_id: 'x' },
        { eintrag_id: '', dossier_id: 'x' },
        { eintrag_id: 'x', dossier_id: '' },
        { eintrag_id: 'x', dossier_id: 1 },
        { eintrag_id: 'x', dossier_id: 'y', mehr: 1 }
      ]) {
        expect(await call(tool, args)).toEqual(answer(AI_TOOL_TEXTS.invalidAssignment))
      }
      expect(newRequests).not.toHaveBeenCalled()
    })
  })

  function accept0(): void {
    connections.accept('claude-desktop', 'Praxis', [{ dossierId: dossier.id, right: 'read' }])
  }

  describe('KI-Notizen (#265)', () => {
    const connect = async (right: 'read' | 'write'): Promise<void> => {
      const first = call('verbindung_anfragen')
      accept(right)
      await first
    }

    it('AK 1: legt ab und liest wieder', async () => {
      await connect('write')
      const saved = await call('notiz_ablegen', {
        text: 'Verlauf',
        dossier_ids: [dossier.publicId]
      })
      const id = db.prepare('SELECT id FROM notes').pluck().get() as string
      const stand = /Stand: (\S+)\.$/.exec(saved.text)![1]
      expect(saved).toEqual({
        text: AI_TOOL_TEXTS.noteSaved(0, 1, id, stand),
        isError: false
      })
      const answer = await call('notizen_lesen', { dossier_id: dossier.publicId.toLowerCase() })
      expect(answer.isError).toBe(false)
      expect(answer.text).toContain(
        `Notiz-ID: ${id}\nStand: ${stand}\nPatientendossiers: ${dossier.publicId}\nText:\nVerlauf`
      )
      const change = { notiz_id: id, stand, text: 'Verlauf, ergänzt' }
      const changed = await call('notiz_aendern', change)
      expect(changed.isError).toBe(false)
      expect(db.prepare('SELECT text FROM notes').pluck().get()).toBe('Verlauf, ergänzt')
      expect(await call('notiz_aendern', change)).toEqual({
        text: AI_TOOL_TEXTS.noteStale,
        isError: true
      })
      expect(await call('notizen_lesen', { dossier_id: dossier.publicId, seite: 2 })).toEqual({
        text: AI_TOOL_TEXTS.noSuchPage(1),
        isError: true
      })
    })

    it('ein eigener Titel erreicht die KI-Anwendung in keiner Antwort', async () => {
      await connect('write')
      await call('notiz_ablegen', { text: 'Verlauf', dossier_ids: [dossier.publicId] })
      const id = db.prepare('SELECT id FROM notes').pluck().get() as string
      // Ein Name, den keine Schwärzung kennt: nur das Weglassen des Titels schützt ihn
      new NoteService(db).setTitle(id, 'Gespräch Frieda Quastenflosser')
      const read = await call('notizen_lesen', { dossier_id: dossier.publicId })
      const stand = /Stand: (\S+)\n/.exec(read.text)![1]
      const answers = [
        read,
        await call('eintraege_durchsuchen', { suchtext: 'Quastenflosser' }),
        await call('eintraege_durchsuchen', { suchtext: 'Verlauf' }),
        await call('notiz_aendern', { notiz_id: id, stand: 'alt', text: 'x' }),
        await call('notiz_aendern', { notiz_id: id, stand, text: 'Verlauf 2' }),
        await call('notizen_lesen', { dossier_id: dossier.publicId, seite: 9 }),
        await call('notizen_lesen', { dossier_id: dossier.publicId })
      ]
      expect(JSON.stringify(answers)).not.toMatch(/Frieda|Quastenflosser|Gespräch/)
      // Der Titel bleibt, wie ihn der USER gesetzt hat
      expect(db.prepare('SELECT title FROM notes').pluck().get()).toBe(
        'Gespräch Frieda Quastenflosser'
      )
      const log = db.prepare('SELECT * FROM ai_accesses').all()
      expect(JSON.stringify(log)).not.toMatch(/Quastenflosser/)
    })

    it('nur mit Leserecht: abgelehnt mit der Stelle, keine Notiz', async () => {
      await connect('read')
      expect(await call('notiz_ablegen', { text: 'x', dossier_ids: [dossier.publicId] })).toEqual({
        text: AI_TOOL_TEXTS.noteDossierReadOnly(1),
        isError: true
      })
      expect(await call('notizen_lesen', { dossier_id: dossier.publicId })).toEqual({
        text: AI_TOOL_TEXTS.noNotes,
        isError: false
      })
    })

    it('unbekannte Ziele', async () => {
      await connect('write')
      expect((await call('notiz_aendern', { notiz_id: 'x', stand: '1', text: 'y' })).text).toBe(
        AI_TOOL_TEXTS.noteNotFound
      )
      expect((await call('notizen_lesen', { dossier_id: 'x' })).text).toBe(
        AI_TOOL_TEXTS.dossierNotFound
      )
      expect((await call('notiz_ablegen', { text: 'x', eintrag_ids: ['x'] })).text).toBe(
        AI_TOOL_TEXTS.noteEntryNotFound(1)
      )
    })

    it.each([
      ['notiz_ablegen', { text: 'x' }, AI_TOOL_TEXTS.invalidNote],
      ['notiz_ablegen', { text: 'x', eintrag_ids: [], dossier_ids: [] }, AI_TOOL_TEXTS.invalidNote],
      ['notiz_ablegen', { text: 'x', eintrag_ids: Array(51).fill('a') }, AI_TOOL_TEXTS.invalidNote],
      ['notiz_ablegen', { text: 'x\u0007', dossier_ids: ['a'] }, AI_TOOL_TEXTS.invalidNote],
      ['notizen_lesen', {}, AI_TOOL_TEXTS.invalidNoteRead],
      ['notizen_lesen', { eintrag_id: 'a' }, AI_TOOL_TEXTS.invalidNoteRead],
      ['notiz_aendern', { notiz_id: 'a', text: 'x' }, AI_TOOL_TEXTS.invalidNoteChange]
    ])('weist %s mit %j ab', async (tool, args, expected) => {
      expect(await call(tool, args)).toEqual({ text: expected, isError: true })
      expect(requests.list()).toEqual([])
    })

    it('erst speichert die offene Notiz, dann zählt ihr Stand (AK 13)', async () => {
      await connect('write')
      const saved = await call('notiz_ablegen', {
        text: 'Verlauf',
        dossier_ids: [dossier.publicId]
      })
      const id = db.prepare('SELECT id FROM notes').pluck().get() as string
      const stand = /Stand: (\S+)\.$/.exec(saved.text)![1]
      flush = async () => {
        db.prepare("UPDATE notes SET text = 'getippt', rev = rev + 1").run()
      }
      expect(await call('notiz_aendern', { notiz_id: id, stand, text: 'neu' })).toEqual({
        text: AI_TOOL_TEXTS.noteStale,
        isError: true
      })
      expect(db.prepare('SELECT text FROM notes').pluck().get()).toBe('getippt')
    })
  })
})
