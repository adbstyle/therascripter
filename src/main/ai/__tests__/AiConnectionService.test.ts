// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { AiConnectionService } from '../AiConnectionService'
import { DossierService } from '../../services/DossierService'
import { applyTestSchema } from '../../db/__tests__/test-utils'

describe('AiConnectionService', () => {
  let dir: string
  let db: Database.Database
  let service: AiConnectionService

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ai-db-'))
    db = new Database(join(dir, 'test.db'))
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
    db.pragma('secure_delete = ON')
    applyTestSchema(db)
    service = new AiConnectionService(db)
  })

  afterEach(() => {
    vi.useRealTimers()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })

  function dossier(firstName: string, lastName = 'Meier'): { id: string; publicId: string } {
    const result = new DossierService(db).create({ firstName, lastName })
    if (!result.ok) throw new Error(result.reason)
    return result.dossier
  }

  const accepted = (...args: Parameters<AiConnectionService['accept']>) => {
    const result = service.accept(...args)
    if (!result.ok) throw new Error(result.reason)
    return result.connection
  }

  it('speichert Name und Rechte', () => {
    const a = dossier('Anna')
    const b = dossier('Ben')
    const connection = accepted('claude-desktop', '  Praxis\u200B  ', [
      { dossierId: a.id, right: 'read' },
      { dossierId: b.id, right: 'write' }
    ])
    expect(connection).toMatchObject({ client: 'claude-desktop', name: 'Praxis' })
    expect(new Map(connection.rights.map((r) => [r.dossierId, r.right]))).toEqual(
      new Map([
        [a.id, 'read'],
        [b.id, 'write']
      ])
    )
    expect(service.findByClient('claude-desktop')).toEqual(connection)
    expect(service.findByClient('claude-code')).toBeNull()
  })

  it('erlaubt eine Verbindung ohne ein einziges Dossier', () => {
    expect(accepted('claude-code', 'Leer', []).rights).toEqual([])
    expect(service.dossierAccess('claude-code')).toEqual([])
  })

  it('lässt Dossiers, die es nicht gibt, still weg', () => {
    const a = dossier('Anna')
    const connection = accepted('claude-code', 'x', [
      { dossierId: 'weg', right: 'write' },
      { dossierId: a.id, right: 'read' }
    ])
    expect(connection.rights).toEqual([{ dossierId: a.id, right: 'read' }])
  })

  it('widersprechen sich zwei Angaben zu einem Dossier, gilt nur Lesen', () => {
    const a = dossier('Anna')
    for (const rights of [
      ['write', 'read'],
      ['read', 'write']
    ] as const) {
      const connection = accepted(
        'claude-code',
        'x',
        rights.map((right) => ({ dossierId: a.id, right }))
      )
      expect(connection.rights).toEqual([{ dossierId: a.id, right: 'read' }])
    }
  })

  it('führt die bestehende Verbindung weiter und ersetzt die Rechte ganz (PC 2)', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'))
    const a = dossier('Anna')
    const b = dossier('Ben')
    const first = accepted('claude-desktop', 'Alt', [{ dossierId: a.id, right: 'write' }])
    vi.setSystemTime(new Date('2026-02-01T10:00:00Z'))
    const second = accepted('claude-desktop', 'Neu', [{ dossierId: b.id, right: 'read' }])
    expect(second).toEqual({
      id: first.id,
      client: 'claude-desktop',
      name: 'Neu',
      rights: [{ dossierId: b.id, right: 'read' }],
      createdAt: '2026-01-01T10:00:00.000Z',
      updatedAt: '2026-02-01T10:00:00.000Z'
    })
    expect(service.list()).toHaveLength(1)
  })

  it.each(['Praxis Müller', 'praxis mueller', '  PRAXIS MÜLLER ', 'Praxis Mu\u0308ller'])(
    'weist den belegten Namen %j ab (AK 5)',
    (name) => {
      accepted('claude-desktop', 'Praxis Müller', [])
      expect(service.accept('claude-code', name, [])).toEqual({ ok: false, reason: 'name-taken' })
      expect(service.findByClient('claude-code')).toBeNull()
    }
  )

  it('der eigene Name ist nicht belegt', () => {
    accepted('claude-desktop', 'Praxis', [])
    expect(service.accept('claude-desktop', 'praxis', []).ok).toBe(true)
  })

  it('ein abgewiesener Name lässt die bestehende Verbindung unverändert', () => {
    const a = dossier('Anna')
    accepted('claude-desktop', 'Eins', [])
    const before = accepted('claude-code', 'Zwei', [{ dossierId: a.id, right: 'read' }])
    expect(service.accept('claude-code', 'eins', []).ok).toBe(false)
    expect(service.findByClient('claude-code')).toEqual(before)
  })

  it.each(['', '   ', '\u200B', 'a\nb'])('nimmt den Namen %j nie an', (name) => {
    expect(() => service.accept('claude-code', name, [])).toThrow()
    expect(service.list()).toEqual([])
  })

  it('schlägt einen freien Namen vor, bei bestehender Verbindung ihren', () => {
    expect(service.suggestName('claude-code')).toBe('Claude Code')
    accepted('claude-desktop', 'claude code', [])
    expect(service.suggestName('claude-code')).toBe('Claude Code 2')
    expect(service.suggestName('claude-desktop')).toBe('claude code')
  })

  it('listet alphabetisch nach Name', () => {
    accepted('claude-desktop', 'Zebra', [])
    accepted('claude-code', 'Äpfel', [])
    expect(service.list().map((c) => c.name)).toEqual(['Äpfel', 'Zebra'])
  })

  it('übergeht Zeilen einer unbekannten KI-Anwendung', () => {
    db.prepare(`INSERT INTO ai_connections VALUES ('x', 'andere', 'A', 'a', 'c', 'u')`).run()
    expect(service.list()).toEqual([])
  })

  it('nennt nur Dossier-IDs, sortiert nach der ID und nicht nach dem Namen', () => {
    const dossiers = ['Anna', 'Ben', 'Carla', 'Dora', 'Emil'].map((n) => dossier(n))
    accepted(
      'claude-code',
      'x',
      dossiers.map((d, i) => ({ dossierId: d.id, right: i === 0 ? 'write' : 'read' }))
    )
    const access = service.dossierAccess('claude-code')!
    expect(access.map((a) => a.publicId)).toEqual(dossiers.map((d) => d.publicId).sort())
    expect(access.filter((a) => a.canWrite)).toEqual([
      { publicId: dossiers[0].publicId, canWrite: true }
    ])
  })

  it('überspringt Dossiers ohne Dossier-ID (von einer älteren App-Version angelegt)', () => {
    const a = dossier('Anna')
    accepted('claude-code', 'x', [{ dossierId: a.id, right: 'read' }])
    db.prepare(`UPDATE dossiers SET public_id = '' WHERE id = ?`).run(a.id)
    expect(service.dossierAccess('claude-code')).toEqual([])
  })

  it('ein gelöschtes Dossier nimmt sein Recht mit', () => {
    const a = dossier('Anna')
    accepted('claude-code', 'x', [{ dossierId: a.id, right: 'write' }])
    db.prepare('DELETE FROM dossiers WHERE id = ?').run(a.id)
    expect(service.findByClient('claude-code')!.rights).toEqual([])
  })

  const inFiles = (needle: string): boolean =>
    ['test.db', 'test.db-wal'].some((file) => {
      const path = join(dir, file)
      return existsSync(path) && readFileSync(path).includes(needle)
    })

  it('benennt um und behält ID und Rechte (#240 AK 2)', () => {
    const a = dossier('Anna')
    const before = accepted('claude-code', 'Unverwechselbarname', [
      { dossierId: a.id, right: 'write' }
    ])
    const result = service.rename(before.id, '  Praxis  ')
    expect(result).toMatchObject({
      ok: true,
      connection: { id: before.id, name: 'Praxis', rights: before.rights }
    })
    expect(inFiles('nverwechselbar')).toBe(false)
  })

  it('weist beim Umbenennen den Namen der anderen Verbindung ab (#240 AK 2)', () => {
    accepted('claude-desktop', 'Praxis Müller', [])
    const before = accepted('claude-code', 'Zwei', [])
    expect(service.rename(before.id, ' praxis mueller ')).toEqual({
      ok: false,
      reason: 'name-taken'
    })
    expect(service.findByClient('claude-code')).toEqual(before)
    expect(service.rename(before.id, 'ZWEI').ok).toBe(true)
  })

  it('ändert die Rechte, behält den Namen und setzt updatedAt (#240 AK 3)', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'))
    const a = dossier('Anna')
    const b = dossier('Ben')
    const before = accepted('claude-code', 'Praxis', [{ dossierId: a.id, right: 'write' }])
    vi.setSystemTime(new Date('2026-02-01T10:00:00Z'))
    expect(service.setRights(before.id, [{ dossierId: b.id, right: 'read' }])).toEqual({
      ok: true,
      connection: {
        ...before,
        rights: [{ dossierId: b.id, right: 'read' }],
        updatedAt: '2026-02-01T10:00:00.000Z'
      }
    })
    expect(service.setRights(before.id, [])).toMatchObject({ connection: { rights: [] } })
  })

  it('meldet beim Ändern eine Verbindung, die es nicht mehr gibt', () => {
    expect(service.rename('weg', 'x')).toEqual({ ok: false, reason: 'connection-gone' })
    expect(service.setRights('weg', [])).toEqual({ ok: false, reason: 'connection-gone' })
  })

  it('behält Name und Rechte über einen Neustart (#240 PC 2)', () => {
    const a = dossier('Anna')
    const connection = accepted('claude-code', 'Alt', [])
    service.rename(connection.id, 'Neu')
    service.setRights(connection.id, [{ dossierId: a.id, right: 'write' }])
    const before = service.list()
    db.close()
    db = new Database(join(dir, 'test.db'))
    expect(new AiConnectionService(db).list()).toEqual(before)
    expect(before[0]).toMatchObject({ name: 'Neu', rights: [{ right: 'write' }] })
  })

  it('entfernt Verbindung und Rechte, ohne Reste in den Dateien', () => {
    const a = dossier('Anna')
    accepted('claude-code', 'Unverwechselbarname', [{ dossierId: a.id, right: 'read' }])
    expect(service.remove('claude-code')).toBe(true)
    expect(service.remove('claude-code')).toBe(false)
    expect(service.dossierAccess('claude-code')).toBeNull()
    expect(db.prepare('SELECT COUNT(*) AS n FROM ai_connection_dossiers').get()).toEqual({ n: 0 })
    for (const file of ['test.db', 'test.db-wal']) {
      const path = join(dir, file)
      if (existsSync(path)) {
        expect(readFileSync(path).includes('nverwechselbar')).toBe(false)
      }
    }
  })
})
