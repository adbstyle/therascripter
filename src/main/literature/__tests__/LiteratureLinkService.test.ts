import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const home = vi.hoisted(() => ({ path: '' }))
vi.mock('electron', () => ({
  app: { getPath: () => home.path },
  BrowserWindow: { getAllWindows: () => [] }
}))
import { initDatabase, getDatabase, closeDatabase } from '../../db/connection'
import { LiteratureRepository } from '../../db/repositories/LiteratureRepository'
import { SessionRepository } from '../../db/repositories/SessionRepository'
import { DossierService } from '../../services/DossierService'
import { SessionDossierService } from '../../services/SessionDossierService'
import { SessionService } from '../../services/SessionService'
import { setChangeEventSenderForTests } from '../../services/ChangeEvents'
import { LiteratureLinkService } from '../LiteratureLinkService'
import { LiteratureService } from '../LiteratureService'

describe('LiteratureLinkService (#279)', () => {
  let service: LiteratureService
  let links: LiteratureLinkService
  let dossiers: DossierService
  let assignments: SessionDossierService
  let sessions: SessionService
  let channels: string[]

  function addWork(id: string, title = `Titel ${id}`): void {
    new LiteratureRepository(getDatabase()).create({
      id,
      format: 'pdf',
      fileName: `${id}.pdf`,
      title,
      author: '',
      year: null
    })
  }

  function addSession(title: string, status: 'recording' | 'error' | 'review' = 'review'): string {
    const repository = new SessionRepository(getDatabase())
    const session = sessions.createSession(title, 'audio')
    repository.update(session.id, { status })
    return session.id
  }

  function addDossier(lastName: string): string {
    const result = dossiers.create({ firstName: 'Test', lastName, confirmDuplicate: true })
    if (!result.ok) throw new Error('dossier')
    return result.dossier.id
  }

  const dossier = (id: string) => ({ kind: 'dossier', id }) as const
  const session = (id: string) => ({ kind: 'session', id }) as const
  const linkRows = (): number =>
    getDatabase()
      .prepare(
        `SELECT (SELECT COUNT(*) FROM literature_dossiers)
              + (SELECT COUNT(*) FROM literature_sessions)`
      )
      .pluck()
      .get() as number
  const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

  beforeEach(async () => {
    home.path = mkdtempSync(join(tmpdir(), 'literature-links-'))
    initDatabase()
    const db = getDatabase()
    service = new LiteratureService(db, {
      literatureDir: join(home.path, 'literature'),
      processor: { stateOf: () => ({ state: 'ready' }), abortWork: vi.fn(), wake: vi.fn() },
      openPath: async () => ''
    })
    links = new LiteratureLinkService(db)
    dossiers = new DossierService(db)
    assignments = new SessionDossierService(db)
    sessions = new SessionService(db)
    await flush()
    channels = []
    setChangeEventSenderForTests((channel) => channels.push(channel))
  })

  afterEach(async () => {
    await flush()
    setChangeEventSenderForTests(null)
    closeDatabase()
    rmSync(home.path, { recursive: true, force: true })
  })

  it('links and unlinks idempotently', async () => {
    addWork('w1')
    const d = addDossier('Berger')
    await flush()
    channels.length = 0

    expect(links.link('w1', dossier(d))).toEqual({ ok: true })
    expect(links.link('w1', dossier(d))).toEqual({ ok: true })
    expect(linkRows()).toBe(1)
    await flush()
    expect(channels).toEqual(['literature:changed'])

    expect(links.unlink('w1', dossier(d))).toEqual({ ok: true })
    expect(links.unlink('w1', dossier(d))).toEqual({ ok: true })
    expect(linkRows()).toBe(0)
  })

  it('links entries in every status and reports them on the lists', async () => {
    addWork('w1', 'Zulu')
    addWork('w2', 'Alpha')
    const recording = addSession('Läuft', 'recording')
    const failed = addSession('Fehler', 'error')
    await flush()
    channels.length = 0

    expect(links.link('w1', session(recording))).toEqual({ ok: true })
    expect(links.link('w2', session(recording))).toEqual({ ok: true })
    expect(links.link('w1', session(failed))).toEqual({ ok: true })
    await flush()
    expect(channels).toContain('sessions:changed')

    const list = assignments.listSessions()
    expect(list.find((s) => s.id === recording)!.literature.map((w) => w.title)).toEqual([
      'Alpha',
      'Zulu'
    ])
    expect(
      service
        .get('w1')!
        .entries.map((e) => e.id)
        .sort()
    ).toEqual([recording, failed].sort())
    expect(
      service
        .listForSession(recording)
        .map((w) => w.id)
        .sort()
    ).toEqual(['w1', 'w2'])
  })

  it('refuses unknown works and targets', () => {
    addWork('w1')
    const d = addDossier('Berger')
    const s = addSession('Weg')
    new SessionRepository(getDatabase()).markDeleting(s)
    const notFound = { ok: false, reason: 'not-found' }

    expect(links.link('nope', dossier(d))).toEqual(notFound)
    expect(links.link('w1', dossier('nope'))).toEqual(notFound)
    expect(links.link('w1', session(s))).toEqual(notFound)
    expect(links.unlink('nope', dossier(d))).toEqual(notFound)
    expect(linkRows()).toBe(0)
  })

  it('shows a work of a dossier once, with its direct link and its entries', () => {
    addWork('direct')
    addWork('via')
    addWork('both')
    addWork('other')
    const d = addDossier('Berger')
    const s = addSession('Erstgespräch')
    assignments.assign(s, d)
    links.link('direct', dossier(d))
    links.link('both', dossier(d))
    links.link('via', session(s))
    links.link('both', session(s))

    const items = Object.fromEntries(service.listForDossier(d).map((item) => [item.id, item]))
    expect(Object.keys(items).sort()).toEqual(['both', 'direct', 'via'])
    expect(items.direct).toMatchObject({ direct: true, via: [] })
    expect(items.via).toMatchObject({ direct: false, via: [{ id: s, title: 'Erstgespräch' }] })
    expect(items.both).toMatchObject({ direct: true, via: [{ id: s }] })
    expect(items.both.dossiers.map((ref) => ref.id)).toEqual([d])
    expect(dossiers.deletePreview(d)!.literatureCount).toBe(3)
    expect(assignments.timeline(d)[0].literature.map((w) => w.id)).toEqual(['both', 'via'])
  })

  it('names on the list every dossier of a work, direct or through an entry, each once', () => {
    addWork('both')
    addWork('none')
    const a = addDossier('Berger')
    const b = addDossier('Zuber')
    const s = addSession('Erstgespräch')
    assignments.assign(s, a)
    assignments.assign(s, b)
    links.link('both', dossier(a))
    links.link('both', session(s))

    const ids = (id: string): string[] => service.list().find((item) => item.id === id)!.dossierIds
    expect(ids('both')).toEqual([a, b].sort())
    expect(ids('none')).toEqual([])
    expect(service.get('both')!.dossierIds).toEqual([a, b].sort())

    new SessionRepository(getDatabase()).markDeleting(s)
    expect(ids('both')).toEqual([a])
  })

  it('hides a link as soon as its entry is marked for deletion', () => {
    addWork('w1')
    const d = addDossier('Berger')
    const s = addSession('Erstgespräch')
    assignments.assign(s, d)
    links.link('w1', session(s))

    const repository = new SessionRepository(getDatabase())
    repository.markDeleting(s)
    expect(service.listForDossier(d)).toEqual([])
    expect(service.get('w1')!.entries).toEqual([])
    expect(service.listForSession(s)).toEqual([])

    repository.scrubMarkedContent(s)
    expect(linkRows()).toBe(0)
  })

  it('keeps the work when a session or a dossier is deleted', async () => {
    addWork('w1')
    const d = addDossier('Berger')
    const s = addSession('Erstgespräch')
    links.link('w1', dossier(d))
    links.link('w1', session(s))
    await flush()
    channels.length = 0

    sessions.deleteSession(s)
    await flush()
    expect(channels).toContain('literature:changed')
    expect(service.get('w1')).toMatchObject({ entries: [], dossiers: [{ id: d }] })

    channels.length = 0
    dossiers.deleteDossier(d, dossiers.deletePreview(d)!.fingerprint)
    await flush()
    expect(channels).toContain('literature:changed')
    expect(service.get('w1')).toMatchObject({ entries: [], dossiers: [] })
    expect(linkRows()).toBe(0)
  })

  it('tells the lists of sessions when a linked work is renamed or removed', async () => {
    addWork('w1')
    addWork('w2')
    const s = addSession('Erstgespräch')
    links.link('w1', session(s))
    await flush()

    channels.length = 0
    service.update('w2', { title: 'Neu' })
    await flush()
    expect(channels).not.toContain('sessions:changed')

    service.update('w1', { title: 'Neu' })
    await flush()
    expect(channels).toContain('sessions:changed')

    channels.length = 0
    service.delete('w1')
    await flush()
    expect(channels).toContain('sessions:changed')
    expect(assignments.listSessions()[0].literature).toEqual([])
  })

  it('reads the works of the session list in one query, however many sessions there are', () => {
    addWork('w1')
    const statements = (): string[] => {
      const spy = vi.spyOn(getDatabase(), 'prepare')
      assignments.listSessions()
      const prepared = spy.mock.calls.map(([sql]) => sql)
      spy.mockRestore()
      return prepared
    }
    links.link('w1', session(addSession('Eins')))
    const one = statements()
    for (let i = 0; i < 20; i++) links.link('w1', session(addSession(`Sitzung ${i}`)))
    const many = statements()

    expect(many).toHaveLength(one.length)
    expect(many.filter((sql) => sql.includes('literature_'))).toHaveLength(1)
  })
})
