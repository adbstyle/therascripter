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
import { NoteRepository } from '../../db/repositories/NoteRepository'
import { NoteService } from '../../services/NoteService'
import { SessionDossierService } from '../../services/SessionDossierService'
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

  it('verdeckt Name und Geburtsdatum aus den Stammdaten in selbst benannten Rollen', () => {
    new DossierService(db).update(dossiers.own.id, { birthDate: '1980-03-05' })
    const id = addEntry({ content: [paragraph(speaker('A'), text(' Hallo'))] })
    const result = new SessionSpeakerService(db).assign({
      sessionId: id,
      dossierId: dossiers.own.id,
      speakerKey: 'A',
      speakerKeys: ['A'],
      target: { kind: 'newPerson', role: 'Mutter von Vorname Nachname, 5.3.1980' }
    })
    expect(result.ok).toBe(true)
    expect(read(id).dossiers[0].speakers[0].role).toBe('Mutter von [PERSON], [DATUM] 1')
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

  describe('Notizen (#265)', () => {
    let count: number

    beforeEach(() => {
      count = 0
    })

    function insert(text: string, dossierIds: string[], sourceIds: string[] = []): string {
      const id = `note-${count++}`
      new NoteRepository(db).insert(id, text, dossierIds, sourceIds, { unchecked: false })
      return id
    }
    const ofDossier = (page = 1) => service.notes(connectionId, dossiers.own.publicId, page)!
    const texts = (result: ReturnType<typeof ofDossier>): string[] =>
      result.items.map((item) => (item.readable ? item.text : 'unlesbar'))
    const anna = (value: unknown = ANNA, to?: string[]) =>
      addEntry({
        to,
        content: [paragraph(value)],
        entityMap: JSON.stringify({
          e1: { original: 'Anna', placeholder: '[PERSON 1]', type: 'PERSON' }
        })
      })

    it('nennt Notiz-ID, Stand und Dossiers, nie die Quell-Einträge', () => {
      const entry = addEntry()
      const id = insert('zur Sitzung', [dossiers.own.id], [entry])
      const [item] = ofDossier().items
      expect(item).toMatchObject({ id, publicIds: [dossiers.own.publicId], readable: true })
      expect(item.readable && item.stand).toMatch(/^1-[0-9a-f]{8}$/)
      expect(JSON.stringify(item)).not.toContain(entry)
    })

    it('AK 9/11: ohne Dossier, mit verborgenem Dossier oder leer gibt es keine Notiz', () => {
      const entry = addEntry()
      insert('ohne Dossier', [], [entry])
      insert('halb verborgen', [dossiers.own.id, dossiers.foreign.id], [entry])
      insert(' \n ', [dossiers.own.id], [entry])
      expect(ofDossier().total).toBe(0)
      expect(service.notes(connectionId, dossiers.foreign.publicId, 1)).toBeNull()
    })

    it('blättert zu zwei Notizen', () => {
      for (let i = 0; i < 3; i++) insert(`n${i}`, [dossiers.own.id])
      expect(ofDossier(2)).toMatchObject({ total: 3, pages: 2 })
      expect(ofDossier(2).items).toHaveLength(1)
      expect(ofDossier(3).items).toEqual([])
    })

    it('schwärzt mit den Einträgen ihrer Dossiers, immer ohne Nummer', () => {
      anna({ ...ANNA, attrs: { ...ANNA.attrs, original: 'Annelie' } })
      insert('Anna und Annelie; [PERSON 1] bleibt.', [dossiers.own.id])
      expect(texts(ofDossier())).toEqual(['[PERSON] und [PERSON]; [PERSON 1] bleibt.'])
    })

    it('schwärzt Name und Geburtsdatum aus den Stammdaten und selbst benannte Personen', () => {
      new DossierService(db).update(dossiers.own.id, { birthDate: '1980-03-05' })
      new DossierPeopleService(db).add(dossiers.own.id, 'Götti Kurt')
      insert(
        'vorname nachname, geboren am 5.3.1980 bzw. 05. März 1980. Kurt und Klient:in kamen.',
        [dossiers.own.id]
      )
      expect(texts(ofDossier())).toEqual([
        '[PERSON], geboren am [DATUM] bzw. [DATUM]. [PERSON] und Klient:in kamen.'
      ])
    })

    it('schwärzt weiter nach dem Lösen der Quelle und nach dem Umhängen der Notiz', () => {
      const entry = anna()
      const id = insert('Anna kam.', [dossiers.own.id])
      new SessionDossierService(db).unassign(entry, dossiers.own.id)
      expect(texts(ofDossier())).toEqual(['[PERSON] kam.'])

      const other = anna(ANNA, [dossiers.second.id])
      const moved = insert('Anna ging.', [dossiers.second.id])
      const notes = new NoteService(db)
      notes.assign(moved, dossiers.own.id)
      notes.unassign(moved, dossiers.second.id)
      sessions.delete(other)
      new NoteService(db).delete(id)
      // Die Quelle ist gelöscht: die Notiz bleibt lesbar (Entscheid zu #265)
      expect(texts(ofDossier())).toEqual(['Anna ging.'])
    })

    it('eine umgehängte Notiz schwärzt mit den Einträgen des früheren Dossiers', () => {
      anna(ANNA, [dossiers.second.id])
      const id = insert('Anna ging.', [dossiers.second.id])
      const notes = new NoteService(db)
      notes.assign(id, dossiers.own.id)
      notes.unassign(id, dossiers.second.id)
      expect(texts(ofDossier())).toEqual(['[PERSON] ging.'])
    })

    it('gleiche entityIds verschiedener Einträge gehen nicht verloren', () => {
      anna()
      addEntry({
        entityMap: JSON.stringify({
          e1: { original: 'Berta', placeholder: '[PERSON 1]', type: 'PERSON' }
        })
      })
      insert('Anna und Berta', [dossiers.own.id])
      expect(texts(ofDossier())).toEqual(['[PERSON] und [PERSON]'])
    })

    it('später erfasste Begriffe der Sperrliste gelten sofort', () => {
      insert('Die Praxis Sonnenhof.', [dossiers.own.id])
      new BlocklistRepository(db).create('Sonnenhof', 'ORT')
      expect(texts(ofDossier())).toEqual(['Die Praxis [ORT].'])
    })

    it('eine kaputte Quelle hält den Text zurück, Datum und Verknüpfungen bleiben', () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      addEntry({ file: 'kaputt Geheim' })
      insert('Geheim', [dossiers.own.id])

      const [hidden] = ofDossier().items

      expect(hidden.readable).toBe(false)
      expect(hidden).not.toHaveProperty('text')
      expect(hidden.publicIds).toEqual([dossiers.own.publicId])
      expect(hidden.day).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    })
  })
})
