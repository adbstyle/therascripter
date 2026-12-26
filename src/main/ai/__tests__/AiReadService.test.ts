// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

vi.mock('electron', () => ({ app: {}, BrowserWindow: { getAllWindows: () => [] } }))

import {
  AiReadService,
  type AiReadableEntry,
  type AiSearchResult,
  type AiSearchScan
} from '../AiReadService'
import { createMatcher } from '../aiSearch'
import { AiConnectionService } from '../AiConnectionService'
import { AiNoteRepository } from '../../db/repositories/AiNoteRepository'
import { DossierService } from '../../services/DossierService'
import { DossierPeopleService } from '../../services/DossierPeopleService'
import { SessionSpeakerService } from '../../services/SessionSpeakerService'
import { SessionRepository } from '../../db/repositories/SessionRepository'
import { SessionDossierRepository } from '../../db/repositories/SessionDossierRepository'
import { BlocklistRepository } from '../../db/repositories/BlocklistRepository'
import { applyTestSchema } from '../../db/__tests__/test-utils'
import type { SessionStatus, SessionType } from '../../../shared/types'

const text = (value: string): unknown => ({ type: 'text', text: value })
const speaker = (key: string): unknown => ({
  type: 'speakerLabel',
  attrs: { speaker: key, label: `Person ${key}` }
})
const paragraph = (...content: unknown[]): unknown => ({ type: 'paragraph', content })
const ANNA = {
  type: 'placeholderChip',
  attrs: { entityId: 'e1', type: 'PERSON', number: 1, original: 'Anna' }
}

describe('AiReadService', () => {
  let db: Database.Database
  let dir: string
  let service: AiReadService
  let sessions: SessionRepository
  let connectionId: string
  let count: number
  const dossiers: Record<'own' | 'second' | 'foreign', { id: string; publicId: string }> = {
    own: { id: '', publicId: '' },
    second: { id: '', publicId: '' },
    foreign: { id: '', publicId: '' }
  }

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    dir = mkdtempSync(join(tmpdir(), 'ai-read-'))
    service = new AiReadService(db)
    sessions = new SessionRepository(db)
    count = 0
    const dossierService = new DossierService(db)
    for (const [key, firstName] of [
      ['foreign', 'Fremd'],
      ['own', 'Vorname'],
      ['second', 'Zweit']
    ] as const) {
      const created = dossierService.create({ firstName, lastName: 'Nachname' })
      if (!created.ok) throw new Error(created.reason)
      dossiers[key] = created.dossier
    }
    const accepted = new AiConnectionService(db).accept('claude-desktop', 'Praxis', [
      { dossierId: dossiers.own.id, right: 'read' }
    ])
    if (!accepted.ok) throw new Error(accepted.reason)
    connectionId = accepted.connection.id
  })

  afterEach(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  function addEntry(
    options: {
      to?: string[]
      type?: SessionType
      status?: SessionStatus
      title?: string
      content?: unknown[]
      summary?: string | null
      entityMap?: string | null
      file?: string
    } = {}
  ): string {
    const type = options.type ?? 'audio'
    const session = sessions.create({ title: options.title ?? 'Sitzung', type })
    const path = join(dir, `${++count}.json`)
    writeFileSync(
      path,
      options.file ??
        JSON.stringify({ type: 'doc', content: options.content ?? [paragraph(text('Hallo'))] })
    )
    sessions.update(session.id, {
      status: options.status ?? 'review',
      anonymizedPath: path,
      summary: options.summary ?? null
    })
    if (options.entityMap !== undefined) {
      db.prepare('UPDATE sessions SET entity_map = ? WHERE id = ?').run(
        options.entityMap,
        session.id
      )
    }
    const assign = new SessionDossierRepository(db)
    for (const dossierId of options.to ?? [dossiers.own.id]) {
      assign.assign(session.id, dossierId, new Date().toISOString())
    }
    return session.id
  }

  const read = (id: string): AiReadableEntry => {
    const view = service.entry(connectionId, id)
    if (!view?.readable) throw new Error('nicht lesbar')
    return view
  }

  it('AK 1: lesbar ist, was fertig ist und in einem lesbaren Dossier liegt', () => {
    const readable = addEntry({ to: [dossiers.own.id, dossiers.foreign.id] })
    const hidden = [
      addEntry({ to: [dossiers.foreign.id] }),
      addEntry({ to: [] }),
      addEntry({ status: 'queued' }),
      addEntry({ status: 'processing' }),
      addEntry({ status: 'error' })
    ]
    const deleting = addEntry()
    sessions.markDeleting(deleting)

    const list = service.entries(connectionId, dossiers.own.publicId, 1)!
    expect(list.items.map((item) => item.id)).toEqual([readable])
    expect(list.items[0]).not.toHaveProperty('transcript')
    for (const id of [...hidden, deleting]) expect(service.entry(connectionId, id)).toBeNull()
    expect(service.entry('andere', readable)).toBeNull()
    expect(service.entries('andere', dossiers.own.publicId, 1)).toBeNull()
    expect(service.entries(connectionId, dossiers.foreign.publicId, 1)).toBeNull()
    expect(service.masterData(connectionId, dossiers.foreign.publicId)).toBeNull()
  })

  it('AK 2: alle Felder, Dokument- und Importtag, leeres Transkript', () => {
    const id = addEntry({
      title: 'Erstgespräch',
      summary: 'Kurz gesagt.',
      content: [paragraph(speaker('A'), text(' Guten Tag'))]
    })
    expect(read(id)).toMatchObject({
      summary: 'Kurz gesagt.',
      transcript: '[Person A]: Guten Tag',
      dayIsImport: false
    })

    const pdf = addEntry({ type: 'pdf', content: [{ type: 'paragraph' }] })
    expect(read(pdf)).toMatchObject({ summary: null, transcript: '', dayIsImport: true })
    sessions.setDocumentDate(pdf, '2024-03-15')
    expect(read(pdf)).toMatchObject({ day: '2024-03-15', dayIsImport: false })
    expect(read(pdf).dossiers).toEqual([{ publicId: dossiers.own.publicId, speakers: [] }])
  })

  it('AK 3, OOS 1: nur Diagnosen und Medikation, zeichengenau', () => {
    db.prepare('UPDATE dossiers SET diagnoses = ?, medication = ?, note = ? WHERE id = ?').run(
      '  F32.1\n',
      'Sertralin ',
      'Geheime Notiz',
      dossiers.own.id
    )
    expect(service.masterData(connectionId, dossiers.own.publicId)).toStrictEqual({
      diagnoses: '  F32.1\n',
      medication: 'Sertralin '
    })
  })

  it('PC 1: Zusammenfassung, Fettschrift, Zeilenumbruch, später erfasster Begriff', () => {
    const id = addEntry({
      title: 'Gespräch mit Anna',
      summary: 'Anna und Brändli',
      content: [
        paragraph(ANNA, text(' heisst '), {
          type: 'text',
          text: 'Anna',
          marks: [{ type: 'bold' }]
        }),
        paragraph(text('Ann'), { type: 'text', text: 'a' }, { type: 'hardBreak' }, text('Brändli'))
      ]
    })
    expect(read(id)).toMatchObject({
      summary: '[PERSON 1] und Brändli',
      transcript: '[PERSON 1] heisst [PERSON 1]\n[PERSON 1]\nBrändli'
    })
    new BlocklistRepository(db).create('Brändli', 'PERSON')
    expect(read(id).summary).toBe('[PERSON 1] und [PERSON]')
  })

  it('PC 6: eine Initiale «B.» ändert die Sprecher-Legende nicht', () => {
    const chip = { ...ANNA, attrs: { ...ANNA.attrs, original: 'B.' } }
    const id = addEntry({
      summary: 'Person B berichtet.',
      content: [paragraph(speaker('B'), text(' Frau '), chip)]
    })
    expect(read(id)).toMatchObject({
      summary: 'Person B berichtet.',
      transcript: '[Person B]: Frau [PERSON 1]',
      dossiers: [{ speakers: [{ label: 'Person B', role: null }] }]
    })
  })

  it('kein Titel: weder Dateiname noch gesetzter Titel', () => {
    for (const type of ['pdf', 'audio'] as const) {
      const id = addEntry({ type, title: 'Bericht Meier' })
      expect(read(id)).not.toHaveProperty('title')
    }
    for (const item of service.entries(connectionId, dossiers.own.publicId, 1)!.items) {
      expect(item).not.toHaveProperty('title')
    }
  })

  it('PC 4–6: Rollen je lesbarem Dossier; ein anderes bleibt samt Rolle unsichtbar', () => {
    const id = addEntry({
      // das fremde Dossier ist zuerst zugeordnet
      to: [dossiers.foreign.id, dossiers.own.id],
      content: [paragraph(speaker('A'), text(' a')), paragraph(speaker('B'), text(' b'))]
    })
    const speakers = new SessionSpeakerService(db)
    const assign = (dossierId: string, speakerKey: string, role: string): void => {
      const result = speakers.assign({
        sessionId: id,
        dossierId,
        speakerKey,
        speakerKeys: ['A', 'B'],
        target: { kind: 'newPerson', role }
      })
      expect(result.ok).toBe(true)
    }
    assign(dossiers.foreign.id, 'B', 'Nachbarin')
    expect(read(id).dossiers).toEqual([
      {
        publicId: dossiers.own.publicId,
        speakers: [
          { label: 'Person A', role: null },
          { label: 'Person B', role: null }
        ]
      }
    ])

    new BlocklistRepository(db).create('Ursula', 'PERSON')
    assign(dossiers.own.id, 'A', 'Chefin Ursula')
    const added = new DossierPeopleService(db).create(dossiers.second.id, 'Mutter')
    if (!added.ok) throw new Error(added.reason)
    new SessionDossierRepository(db).assign(id, dossiers.second.id, new Date().toISOString())
    speakers.assign({
      sessionId: id,
      dossierId: dossiers.second.id,
      speakerKey: 'A',
      speakerKeys: ['A', 'B'],
      target: { kind: 'person', personId: added.person.id }
    })
    new AiConnectionService(db).accept('claude-desktop', 'Praxis', [
      { dossierId: dossiers.own.id, right: 'read' },
      { dossierId: dossiers.second.id, right: 'read' }
    ])

    const views = Object.fromEntries(read(id).dossiers.map((d) => [d.publicId, d.speakers]))
    expect(Object.keys(views)).toHaveLength(2)
    expect(views[dossiers.own.publicId][0].role).toBe('Chefin [PERSON] 1')
    expect(views[dossiers.second.publicId][0].role).toBe('Mutter 1')
    expect(JSON.stringify(read(id))).not.toContain('Nachbarin')
  })

  it('kaputte Datei oder EntityMap: verweigert, die Liste läuft weiter, Log ohne Inhalt', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const broken = [
      addEntry({ file: 'Geheim Anna {' }),
      addEntry({ file: '{"type":"x"}' }),
      addEntry({ entityMap: 'Geheim Anna {' }),
      addEntry({ entityMap: '[]' })
    ]
    const good = addEntry()
    const items = service.entries(connectionId, dossiers.own.publicId, 1)!.items
    expect(items.filter((item) => item.readable).map((item) => item.id)).toEqual([good])
    for (const id of broken)
      expect(service.entry(connectionId, id)).toMatchObject({ readable: false })
    const logged = JSON.stringify(log.mock.calls)
    expect(logged).toContain('Eintrag nicht lesbar')
    expect(logged).not.toContain('Geheim')
    expect(logged).not.toContain(dir)
  })

  it('16 Einträge sind zwei Seiten, älteste zuerst', () => {
    const ids = Array.from({ length: 16 }, (_, i) => {
      const id = addEntry()
      db.prepare('UPDATE sessions SET created_at = ? WHERE id = ?').run(
        `2026-01-${String(30 - i).padStart(2, '0')}T10:00:00.000Z`,
        id
      )
      return id
    }).reverse()
    const first = service.entries(connectionId, dossiers.own.publicId, 1)!
    expect(first).toMatchObject({ total: 16, pages: 2 })
    expect(first.items.map((item) => item.id)).toEqual(ids.slice(0, 15))
    expect(service.entries(connectionId, dossiers.own.publicId, 2)!.items[0].id).toBe(ids[15])
    expect(service.entries(connectionId, dossiers.own.publicId, 3)!.items).toEqual([])
  })

  describe('Suche (#262)', () => {
    const scan = async (
      query: string,
      options: { publicId?: string; from?: string; budgetMs?: number } = {}
    ): Promise<AiSearchScan> => {
      const found = await service.scan(
        connectionId,
        {
          match: createMatcher(query)!,
          publicId: options.publicId ?? null,
          from: options.from ?? null
        },
        options.budgetMs
      )
      if (typeof found === 'string') throw new Error(found)
      return found
    }
    const search = async (
      query: string,
      options: Parameters<typeof scan>[1] = {}
    ): Promise<AiSearchResult> => service.searchResult(connectionId, await scan(query, options))!
    const hitIds = (result: AiSearchResult): string[] => result.hits.map((hit) => hit.view.id)
    const created = (id: string, day: number): void => {
      db.prepare('UPDATE sessions SET created_at = ? WHERE id = ?').run(
        `2026-01-${String(day).padStart(2, '0')}T10:00:00.000Z`,
        id
      )
    }
    const releaseBoth = (): void => {
      new AiConnectionService(db).accept('claude-desktop', 'Praxis', [
        { dossierId: dossiers.own.id, right: 'read' },
        { dossierId: dossiers.second.id, right: 'read' }
      ])
    }

    it('AK 1, AK 2: alle lesbaren Dossiers, jeder Eintrag einmal, oder eines', async () => {
      releaseBoth()
      const title = addEntry({ summary: 'Albtraum' })
      const summary = addEntry({ summary: 'Ein Albtraum.', to: [dossiers.second.id] })
      const both = addEntry({
        content: [paragraph(text('ALBTRAUM'))],
        to: [dossiers.own.id, dossiers.second.id, dossiers.foreign.id]
      })
      created(title, 3)
      created(summary, 2)
      created(both, 1)
      addEntry({ summary: 'Albtraum', to: [dossiers.foreign.id] })
      addEntry({ summary: 'Albtraum', status: 'processing' })
      sessions.markDeleting(addEntry({ summary: 'Albtraum' }))

      const all = await search('Albtraum')
      expect(hitIds(all)).toEqual([title, summary, both])
      expect(all).toMatchObject({ total: 3, searched: 3, pending: 0, next: null })
      expect(all.hits[2].view.dossiers.map((d) => d.publicId).sort()).toEqual(
        [dossiers.own.publicId, dossiers.second.publicId].sort()
      )
      const second = await search('Albtraum', { publicId: dossiers.second.publicId })
      expect(hitIds(second)).toEqual([summary, both])
      expect(second.total).toBe(2)

      for (const publicId of [dossiers.foreign.publicId, 'ZZZZ-ZZZZ']) {
        expect(
          await service.scan(connectionId, {
            match: createMatcher('Albtraum')!,
            publicId,
            from: null
          })
        ).toBe('dossier-not-found')
      }
    })

    it('ein Wort, das nur im Titel steht, trifft nicht', async () => {
      addEntry({ title: 'Albtraum' })
      expect(await search('Albtraum')).toMatchObject({ hits: [], searched: 1 })
    })

    it('PC 1: nur der geschwärzte Text trifft', async () => {
      new BlocklistRepository(db).create('Brändli', 'PERSON')
      const id = addEntry({
        summary: 'Kartenname und Momentname',
        content: [paragraph(ANNA, text(' Huber bei Brändli'))],
        entityMap: JSON.stringify({
          e2: { original: 'Kartenname', placeholder: '[ORT 1]', type: 'ORT' }
        })
      })
      db.prepare('UPDATE sessions SET summary_entity_snapshot = ? WHERE id = ?').run(
        JSON.stringify({ '[PERSON 2]': 'Momentname Huber' }),
        id
      )
      addEntry({ type: 'pdf', title: 'Dateiname' })
      db.prepare(
        `INSERT INTO search_chunks (session_id, gen, field, ord, units, text)
         VALUES (?, 1, 'body', 0, '[]', 'Nurimindex')`
      ).run(id)

      for (const query of [
        'Anna',
        'Kartenname',
        'Momentname',
        'Huber',
        'Brändli',
        'Dateiname',
        'Nurimindex'
      ]) {
        const result = await search(query)
        expect(result).toMatchObject({ hits: [], searched: 2 })
      }
      expect(hitIds(await search('[PERSON 1]'))).toEqual([id])
    })

    it('PC 1: ein kaputter Eintrag zählt, trifft aber nie', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      addEntry({ summary: 'Albtraum', file: 'Albtraum {' })
      expect(await search('Albtraum')).toMatchObject({ hits: [], searched: 0, unreadable: 1 })
    })

    it('PC 1: was sich zwischen Suche und Antwort ändert, gilt', async () => {
      releaseBoth()
      const assign = new SessionDossierRepository(db)
      const both = [dossiers.own.id, dossiers.second.id]
      const removed = addEntry({ summary: 'Albtraum' })
      const unassigned = addEntry({ summary: 'Albtraum', to: both })
      const blocked = addEntry({ summary: 'Geheimwort Albtraum' })
      const changed = addEntry({ summary: 'Albtraum' })
      const kept = addEntry({ summary: 'Albtraum' })
      const found = await scan('Albtraum', { publicId: dossiers.own.publicId })
      expect(found.hits).toHaveLength(5)

      sessions.markDeleting(removed)
      assign.unassign(unassigned, dossiers.own.id)
      new BlocklistRepository(db).create('Albtraum', 'SONSTIGES')
      new BlocklistRepository(db).create('Geheimwort', 'SONSTIGES')
      const none = service.searchResult(connectionId, found)!
      expect(none).toMatchObject({ hits: [], total: 3, searched: 3 })
      db.prepare('DELETE FROM blocklist').run()
      sessions.update(changed, { summary: 'Ruhig' })
      expect(hitIds(service.searchResult(connectionId, found)!).sort()).toEqual(
        [blocked, kept].sort()
      )

      new AiConnectionService(db).accept('claude-desktop', 'Praxis', [])
      expect(service.searchResult(connectionId, found)).toBeNull()
    })

    it('AK 1: Stück um Stück, neueste zuerst, jeder genau einmal', async () => {
      const ids = [1, 2, 3].map((day) => {
        const id = addEntry({ summary: 'Albtraum' })
        created(id, day)
        return id
      })
      const seen: string[] = []
      let from: string | undefined
      for (let i = 0; i < 3; i++) {
        const result = await search('Albtraum', { from, budgetMs: 0 })
        expect(result).toMatchObject({ searched: 1, pending: 2 - i })
        seen.push(...hitIds(result))
        from = result.next ?? undefined
      }
      expect(from).toBeUndefined()
      expect(seen).toEqual([...ids].reverse())
      expect(
        await service.scan(connectionId, {
          match: createMatcher('Albtraum')!,
          publicId: null,
          from: 'weg'
        })
      ).toBe('cursor-gone')
    })

    it('höchstens zehn Treffer-Einträge je Aufruf', async () => {
      for (let i = 0; i < 11; i++) addEntry({ summary: 'Albtraum' })
      const first = await search('Albtraum')
      expect(first).toMatchObject({ searched: 10, pending: 1 })
      expect(first.hits).toHaveLength(10)
      const rest = await search('Albtraum', { from: first.next! })
      expect(rest.hits).toHaveLength(1)
      expect(rest.next).toBeNull()
    })

    it('gibt zwischen Einträgen frei; eine geschlossene Datenbank bricht ab', async () => {
      for (let i = 0; i < 3; i++) addEntry()
      let ran = false
      setImmediate(() => (ran = true))
      await scan('Hallo')
      expect(ran).toBe(true)

      const running = scan('Hallo')
      db.close()
      await expect(running).rejects.toThrow()
    })
  })

  describe('KI-Notizen (#265)', () => {
    let notes: AiNoteRepository

    beforeEach(() => {
      notes = new AiNoteRepository(db)
    })

    const ofDossier = (page = 1) =>
      service.notes(connectionId, { publicId: dossiers.own.publicId }, page)!
    const ofEntry = (entryId: string) => service.notes(connectionId, { entryId }, 1)!
    const texts = (result: ReturnType<typeof ofDossier>): string[] =>
      result.items.map((item) => (item.readable ? item.text : 'unlesbar'))
    const anna = (value: unknown = ANNA) =>
      addEntry({
        content: [paragraph(value)],
        entityMap: JSON.stringify({
          e1: { original: 'Anna', placeholder: '[PERSON 1]', type: 'PERSON' }
        })
      })

    it('das Dossier findet auch die Notizen seiner Einträge', () => {
      const entry = addEntry()
      notes.insert('zum Eintrag', [entry], [])
      expect(texts(ofDossier())).toEqual(['zum Eintrag'])
      expect(texts(ofEntry(entry))).toEqual(['zum Eintrag'])
      expect(ofEntry(entry).items[0]).toMatchObject({ entries: [{ id: entry }], publicIds: [] })
    })

    it('AK 5: eine verborgene Verknüpfung verbirgt die Notiz, ohne Spur in Zahl und Seiten', () => {
      const entry = addEntry()
      const hidden = addEntry({ to: [dossiers.foreign.id] })
      const unfinished = addEntry({ status: 'processing' })
      for (let i = 0; i < 4; i++) notes.insert(`sichtbar ${i}`, [entry], [])
      const before = ofDossier()
      notes.insert('Eintrag verborgen', [entry, hidden], [])
      notes.insert('Dossier verborgen', [entry], [dossiers.foreign.id])
      notes.insert('nicht fertig', [entry, unfinished], [])

      expect(ofDossier()).toEqual(before)
      expect(before).toMatchObject({ total: 4, pages: 1 })
      expect(service.notes(connectionId, { entryId: hidden }, 1)).toBeNull()
      expect(service.notes(connectionId, { publicId: dossiers.foreign.publicId }, 1)).toBeNull()
    })

    it('AK 5: Entzug und Lösen wirken sofort', () => {
      const entry = addEntry({ to: [dossiers.own.id, dossiers.foreign.id] })
      notes.insert('x', [entry], [dossiers.own.id])
      expect(ofEntry(entry).total).toBe(1)

      new SessionDossierRepository(db).unassign(entry, dossiers.own.id)
      expect(service.notes(connectionId, { entryId: entry }, 1)).toBeNull()
      expect(ofDossier().total).toBe(0)
    })

    it('blättert zu vier Notizen', () => {
      const entry = addEntry()
      for (let i = 0; i < 5; i++) notes.insert(`n${i}`, [entry], [])
      expect(ofDossier(2)).toMatchObject({ total: 5, pages: 2 })
      expect(ofDossier(2).items).toHaveLength(1)
      expect(ofDossier(3).items).toEqual([])
    })

    it('schwärzt Namen und Varianten, die nur am Chip stehen, immer ohne Nummer', () => {
      const entry = anna({
        ...ANNA,
        attrs: { ...ANNA.attrs, original: 'Annelie' }
      })
      notes.insert('Anna und Annelie; [PERSON 1] bleibt.', [entry], [])
      expect(texts(ofEntry(entry))).toEqual(['[PERSON] und [PERSON]; [PERSON 1] bleibt.'])
    })

    it('schwärzt mit den Einträgen eines verknüpften Dossiers', () => {
      anna()
      notes.insert('Anna kam.', [], [dossiers.own.id])
      expect(texts(ofDossier())).toEqual(['[PERSON] kam.'])
    })

    it('gleiche entityIds verschiedener Einträge gehen nicht verloren', () => {
      const first = anna()
      const second = addEntry({
        entityMap: JSON.stringify({
          e1: { original: 'Berta', placeholder: '[PERSON 1]', type: 'PERSON' }
        })
      })
      notes.insert('Anna und Berta', [first, second], [])
      expect(texts(ofDossier())).toEqual(['[PERSON] und [PERSON]'])
    })

    it('später erfasste Begriffe der Sperrliste gelten sofort', () => {
      const entry = addEntry()
      notes.insert('Die Praxis Sonnenhof.', [entry], [])
      new BlocklistRepository(db).create('Sonnenhof', 'ORT')
      expect(texts(ofEntry(entry))).toEqual(['Die Praxis [ORT].'])
    })

    it('eine kaputte Quelle hält den Text zurück, Datum und Verknüpfungen bleiben', () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const entry = addEntry()
      addEntry({ file: 'kaputt Geheim' })
      notes.insert('Geheim', [], [dossiers.own.id])
      notes.insert('lesbar', [entry], [])

      const result = ofDossier()

      expect(texts(result).sort()).toEqual(['lesbar', 'unlesbar'])
      const hidden = result.items.find((item) => !item.readable)!
      expect(hidden).not.toHaveProperty('text')
      expect(hidden.publicIds).toEqual([dossiers.own.publicId])
      expect(hidden.day).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    })
  })
})
