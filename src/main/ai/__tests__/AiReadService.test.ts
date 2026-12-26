// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

vi.mock('electron', () => ({ app: {}, BrowserWindow: { getAllWindows: () => [] } }))

import { AiReadService, type AiReadableEntry } from '../AiReadService'
import { AiConnectionService } from '../AiConnectionService'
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
      title: 'Erstgespräch',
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

  it('PC 1: Titel, Zusammenfassung, Fettschrift, Zeilenumbruch, später erfasster Begriff', () => {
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
      title: 'Gespräch mit [PERSON 1]',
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

  it('PC 2: der Dateiname eines PDFs geht erst nach dem Umbenennen hinaus', () => {
    const id = addEntry({ type: 'pdf', title: 'Bericht Meier' })
    expect(read(id).title).toMatch(/^Dokument vom \d\d\.\d\d\.\d{4}$/)
    sessions.update(id, { title: ' Bericht Meier ' })
    expect(read(id).title).toMatch(/^Dokument vom/)
    sessions.update(id, { title: 'Austrittsbericht' })
    expect(read(id).title).toBe('Austrittsbericht')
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
})
