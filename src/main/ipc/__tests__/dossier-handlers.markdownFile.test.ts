import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { basename, dirname, join } from 'path'
import { fileURLToPath } from 'url'

const home = vi.hoisted(() => ({ path: '' }))
vi.mock('electron', () => ({
  clipboard: {},
  ipcMain: { handle: vi.fn() },
  app: { getPath: () => home.path },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../recording-handlers', () => ({ getActiveSessionId: () => null }))

import { handleDossierExportMarkdownFile } from '../dossier-handlers'
import { exportMarkdownFileToClipboard } from '../review-handlers'
import { onDossiersDeleted, onExportOutdated, onSessionsDeleted } from '../../services/ChangeEvents'
import { clearExportOfDeleted } from '../../services/MarkdownExport'
import { applyTestSchema } from '../../db/__tests__/test-utils'
import { DossierService } from '../../services/DossierService'
import { LiteratureRepository } from '../../db/repositories/LiteratureRepository'
import { LiteratureLinkService } from '../../literature/LiteratureLinkService'
import { DossierPeopleService } from '../../services/DossierPeopleService'
import { SessionDossierService } from '../../services/SessionDossierService'
import { SessionSpeakerService } from '../../services/SessionSpeakerService'
import { SessionService } from '../../services/SessionService'
import type { SessionStatus } from '../../../shared/types'
import type { SpeakerTarget } from '../../../shared/types/Speakers'
import type { ViewMode } from '../../../shared/types/ViewMode'

/** #247 — Export gegen eine echte Datenbank und echte Transkript-Dateien. */
describe('dossier:exportMarkdownFile', () => {
  let db: Database.Database
  let dossiers: DossierService
  let assignments: SessionDossierService
  let dossierId: string
  let exportDir: string
  let board: { clear: ReturnType<typeof vi.fn>; writeBuffer: ReturnType<typeof vi.fn> }

  function entry(
    title: string,
    createdAt: string,
    options: { status?: SessionStatus; type?: 'audio' | 'pdf'; words?: string } = {}
  ): string {
    const sessions = new SessionService(db)
    const { id } = sessions.createSession(title, options.type ?? 'audio')
    const path = join(home.path, `${id}.json`)
    const text = options.words ?? `Text von ${title}`
    writeFileSync(
      path,
      JSON.stringify({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'speakerLabel', attrs: { speaker: 'A', label: 'Person A' } },
              { type: 'text', text: ` ${text} ` },
              { type: 'placeholderChip', attrs: { type: 'PERSON', number: 1, original: 'Ruth' } }
            ]
          }
        ]
      })
    )
    db.prepare(
      `UPDATE sessions SET created_at = ?, status = ?, anonymized_path = ?, title_plain = ?,
         summary = '[PERSON 1] schläft besser.', summary_plain = 'Ruth schläft besser.'
       WHERE id = ?`
    ).run(createdAt, options.status ?? 'review', path, `${title} (Ruth)`, id)
    assignments.assign(id, dossierId)
    return id
  }

  async function run(viewMode: ViewMode): Promise<{ name: string; markdown: string }> {
    await handleDossierExportMarkdownFile(
      dossiers,
      assignments,
      { dossierId, viewMode },
      exportDir,
      board
    )
    const [path] = readdirSync(exportDir, { recursive: true, encoding: 'utf8' }).filter((p) =>
      p.endsWith('.md')
    )
    return { name: basename(path), markdown: readFileSync(join(exportDir, path), 'utf8') }
  }

  beforeEach(() => {
    home.path = mkdtempSync(join(tmpdir(), 'dossier-export-test-'))
    exportDir = join(home.path, 'export')
    board = { clear: vi.fn(), writeBuffer: vi.fn() }
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    dossiers = new DossierService(db)
    assignments = new SessionDossierService(db)
    const created = dossiers.create({
      firstName: 'Ruth',
      lastName: 'Gerber',
      birthDate: '1984-03-09'
    })
    if (!created.ok) throw new Error(created.reason)
    dossierId = created.dossier.id
    dossiers.update(dossierId, { diagnoses: 'F41.1', note: 'Hausarzt' })
  })

  afterEach(() => {
    db.close()
    rmSync(home.path, { recursive: true, force: true })
  })

  it('is the same with and without linked literature (#279 OOS 5)', async () => {
    const sessionId = entry('Erste', '2026-11-10T10:00:00.000Z')
    const before = (await run('plain')).markdown

    new LiteratureRepository(db).create({
      id: 'w1',
      format: 'pdf',
      fileName: 'w1.pdf',
      title: 'Verknüpftes Werk',
      author: 'Muster',
      year: 2019
    })
    const links = new LiteratureLinkService(db)
    links.link('w1', { kind: 'dossier', id: dossierId })
    links.link('w1', { kind: 'session', id: sessionId })

    const after = (await run('plain')).markdown
    expect(after).toBe(before)
    expect(after).not.toContain('Verknüpftes Werk')
  })

  it('puts only the file on the clipboard, finished entries oldest first', async () => {
    entry('Zweite', '2026-11-20T10:00:00.000Z')
    entry('Erste', '2026-11-10T10:00:00.000Z', { type: 'pdf' })
    entry('Laufend', '2026-11-25T10:00:00.000Z', { status: 'processing' })

    const { name, markdown } = await run('pseudonymized')

    expect(name).toBe('Patientendossier.md')
    expect(markdown.match(/^## .+$/gm)).toEqual([
      '## Stammdaten',
      '## Dokument vom 10.11.2026',
      '## Sitzung vom 20.11.2026'
    ])
    expect(markdown).toContain('[PERSON 1] schläft besser.')
    const { publicId } = dossiers.get(dossierId)!
    for (const secret of ['Ruth', 'Gerber', publicId, '1984', 'Hausarzt']) {
      expect(markdown).not.toContain(secret)
    }
    expect(board.clear).toHaveBeenCalledTimes(1)
    expect(board.writeBuffer).toHaveBeenCalledTimes(1)
    const [format, url] = board.writeBuffer.mock.calls[0]
    expect(format).toBe('public.file-url')
    const file = fileURLToPath(url.toString('utf8'))
    expect(basename(file)).toBe(name)
    expect(dirname(dirname(file))).toBe(exportDir)
  })

  it('plain view: resolved summaries and originals, no title', async () => {
    entry('Erste', '2026-11-10T10:00:00.000Z')
    const { name, markdown } = await run('plain')
    expect(name).toBe('Patientendossier.md')
    expect(markdown).not.toContain('Erste (Ruth)')
    expect(markdown).toContain('Ruth schläft besser.')
    expect(markdown).toContain('Text von Erste Ruth')
    expect(markdown).not.toContain('[PERSON 1] schläft')
  })

  it('names speakers from the view of the exported dossier (#257)', async () => {
    const created = dossiers.create({ firstName: 'Ben', lastName: 'Muster' })
    if (!created.ok) throw new Error(created.reason)
    const ben = created.dossier.id
    const people = new DossierPeopleService(db)
    const speakers = new SessionSpeakerService(db)
    const partner = people.add(ben, 'Partner:in')
    if (!partner.ok) throw new Error(partner.reason)

    entry('Einzel', '2026-11-05T10:00:00.000Z')
    const couple = entry('Paar', '2026-11-10T10:00:00.000Z')
    assignments.assign(couple, ben)
    const assign = (dossier: string, personId: string): void => {
      const result = speakers.assign({
        sessionId: couple,
        dossierId: dossier,
        speakerKey: 'A',
        speakerKeys: ['A'],
        target: { kind: 'person', personId }
      })
      if (!result.ok) throw new Error(result.reason)
    }
    assign(dossierId, people.list(dossierId)[0].id)
    assign(ben, partner.person.id)

    const own = (await run('pseudonymized')).markdown
    expect(own).toContain('[Person A]: Text von Einzel')
    expect(own).toContain('[Klient:in 1]: Text von Paar')

    dossierId = ben
    const { markdown } = await run('pseudonymized')
    expect(markdown).toContain('[Partner:in 1]: Text von Paar')
    expect(markdown).not.toContain('[Klient:in 1]:')
  })

  it('fails as a whole and leaves the clipboard alone when a transcript is unreadable', async () => {
    entry('Erste', '2026-11-10T10:00:00.000Z')
    const broken = entry('Zweite', '2026-11-20T10:00:00.000Z')
    rmSync(join(home.path, `${broken}.json`))
    await expect(run('pseudonymized')).rejects.toThrow()
    expect(board.clear).not.toHaveBeenCalled()
    expect(existsSync(exportDir)).toBe(false)
  })

  describe('löschen nimmt die kopierte Datei mit', () => {
    let off: Array<() => void>
    beforeEach(() => {
      off = [
        onSessionsDeleted((ids) => clearExportOfDeleted('sessionIds', ids, exportDir)),
        onDossiersDeleted((ids) => clearExportOfDeleted('dossierIds', ids, exportDir)),
        onExportOutdated((kind, ids) => clearExportOfDeleted(kind, ids, exportDir))
      ]
    })
    afterEach(() => off.forEach((unregister) => unregister()))

    function deleteDossier(id: string): void {
      const result = dossiers.deleteDossier(id, dossiers.deletePreview(id)!.fingerprint)
      expect(result.ok).toBe(true)
    }

    it('mit dem Dossier', async () => {
      await run('plain')
      deleteDossier(dossierId)
      expect(existsSync(exportDir)).toBe(false)
    })

    it('mit einer enthaltenen Sitzung, nicht mit einer fremden', async () => {
      const inside = entry('Erste', '2026-11-10T10:00:00.000Z')
      const unfinished = entry('Laufend', '2026-11-11T10:00:00.000Z', { status: 'error' })
      await run('plain')
      const sessions = new SessionService(db)
      sessions.deleteSession(unfinished)
      expect(existsSync(exportDir)).toBe(true)
      sessions.deleteSession(inside)
      expect(existsSync(exportDir)).toBe(false)
    })

    it('eine einzeln kopierte Sitzung auch mit ihrem Dossier, wenn die Sitzung bleibt', async () => {
      const other = dossiers.create({ firstName: 'Max', lastName: 'Muster' })
      if (!other.ok) throw new Error(other.reason)
      const shared = entry('Paar', '2026-11-10T10:00:00.000Z')
      assignments.assign(shared, other.dossier.id)
      await exportMarkdownFileToClipboard(
        { sessionId: shared, fileName: 'Paar.md', markdown: 'Ruth Gerber' },
        assignments,
        exportDir,
        board
      )
      deleteDossier(dossierId)
      expect(assignments.listForSession(shared)).toHaveLength(1)
      expect(existsSync(exportDir)).toBe(false)
    })

    it('auch wenn während des Exports gelöscht wird', async () => {
      const id = entry('Erste', '2026-11-10T10:00:00.000Z')
      const pending = run('plain')
      new SessionService(db).deleteSession(id)
      await expect(pending).rejects.toThrow()
      expect(existsSync(exportDir)).toBe(false)
      expect(board.clear).not.toHaveBeenCalled()
    })

    describe('und ebenso, was darin nicht mehr gilt (#257)', () => {
      let sessionId: string
      let people: DossierPeopleService
      let speakers: SessionSpeakerService
      let personId: string

      const assign = (
        target: SpeakerTarget,
        speakerKey = 'A',
        dossier: string | null = dossierId
      ): void => {
        const input = { sessionId, dossierId: dossier, speakerKey, speakerKeys: ['A', 'B', 'C'] }
        expect(speakers.assign({ ...input, target }).ok).toBe(true)
      }
      const exportSession = (): Promise<void> =>
        exportMarkdownFileToClipboard(
          { sessionId, fileName: 'Sitzung.md', markdown: '[Anna Meier 1]: Text' },
          assignments,
          exportDir,
          board
        )
      const addOther = (): string => {
        const created = dossiers.create({ firstName: 'Max', lastName: 'Muster' })
        if (!created.ok) throw new Error(created.reason)
        return created.dossier.id
      }

      beforeEach(() => {
        people = new DossierPeopleService(db)
        speakers = new SessionSpeakerService(db)
        sessionId = entry('Erste', '2026-11-10T10:00:00.000Z')
        const added = people.add(dossierId, 'Anna Meier')
        if (!added.ok) throw new Error(added.reason)
        personId = added.person.id
        assign({ kind: 'person', personId })
      })

      it.each<[string, () => void]>([
        ['korrigierte Rolle', () => people.changeRole(personId, 'Mutter')],
        ['entfernte Person', () => people.remove(personId)],
        ['aufgehobene Zuordnung', () => assign({ kind: 'none' })],
        ['ersetzte Zuordnung', () => assign({ kind: 'self' })],
        ['ersetzt durch eine neue Person', () => assign({ kind: 'newPerson', role: 'Vater' })],
        ['gelöste Sitzung', () => assignments.unassign(sessionId, dossierId)]
      ])('%s', async (_case, change) => {
        expect((await run('pseudonymized')).markdown).toContain('[Anna Meier 1]')
        change()
        expect(existsSync(exportDir)).toBe(false)
      })

      it('gilt auch für die einzeln kopierte Sitzung', async () => {
        await exportSession()
        people.changeRole(personId, 'Mutter')
        expect(existsSync(exportDir)).toBe(false)
        await exportSession()
        assign({ kind: 'none' })
        expect(existsSync(exportDir)).toBe(false)
      })

      it('getauschte Sprecher', async () => {
        assign({ kind: 'self' }, 'B')
        await run('pseudonymized')
        expect(speakers.swap({ sessionId, dossierId, speakerKeys: ['A', 'B'] }).ok).toBe(true)
        expect(existsSync(exportDir)).toBe(false)
      })

      it('nicht bei einer reinen Ergänzung oder ohne Änderung', async () => {
        const other = addOther()
        await run('pseudonymized')
        people.add(dossierId, 'Vater')
        assign({ kind: 'self' }, 'B')
        assign({ kind: 'newPerson', role: 'Kind' }, 'C')
        assign({ kind: 'person', personId })
        people.changeRole(personId, 'anna meier')
        assignments.assign(sessionId, other)
        expect(existsSync(exportDir)).toBe(true)
      })

      it('nicht bei einem anderen Dossier', async () => {
        const other = addOther()
        const added = people.add(other, 'Mutter')
        if (!added.ok) throw new Error(added.reason)
        await run('pseudonymized')
        people.remove(added.person.id)
        expect(existsSync(exportDir)).toBe(true)
      })

      it('auch während die Einträge des Dossiers gelesen werden', async () => {
        const pending = run('pseudonymized')
        people.changeRole(personId, 'Mutter')
        const { markdown } = await pending
        expect(markdown).toContain('[Mutter 1]')
        expect(markdown).not.toContain('Anna Meier')
      })

      it('gelöste Sitzung, während die Einträge gelesen werden', async () => {
        const other = addOther()
        const added = people.add(other, 'Mutter')
        if (!added.ok) throw new Error(added.reason)
        assignments.assign(sessionId, other)
        assign({ kind: 'person', personId: added.person.id }, 'A', other)

        const pending = run('pseudonymized')
        assignments.unassign(sessionId, dossierId)
        await expect(pending).rejects.toThrow()
        expect(existsSync(exportDir)).toBe(false)
        expect(board.clear).not.toHaveBeenCalled()
      })

      it('auch während die Datei geschrieben wird', async () => {
        const pending = exportSession()
        people.remove(personId)
        await expect(pending).rejects.toThrow()
        expect(existsSync(exportDir)).toBe(false)
        expect(board.clear).not.toHaveBeenCalled()
      })
    })
  })

  it('rejects an unknown dossier and an invalid view', async () => {
    dossiers.deleteDossier(dossierId, dossiers.deletePreview(dossierId)!.fingerprint)
    await expect(run('plain')).rejects.toThrow(/not found/)
    await expect(run('alles' as ViewMode)).rejects.toThrow(/IPC dossier:exportMarkdownFile/)
    expect(board.clear).not.toHaveBeenCalled()
  })

  it('50 long entries stay far below the 2 s budget', async () => {
    const words = 'Heute geht es etwas besser als letzte Woche. '.repeat(1500)
    for (let i = 0; i < 50; i++) {
      entry(`Sitzung ${i}`, new Date(Date.UTC(2026, 0, 1 + i, 10)).toISOString(), { words })
    }
    const start = performance.now()
    const { markdown } = await run('pseudonymized')
    const ms = performance.now() - start
    expect(markdown.match(/^### Transkript$/gm)).toHaveLength(50)
    expect(ms).toBeLessThan(2000)
  })
})
