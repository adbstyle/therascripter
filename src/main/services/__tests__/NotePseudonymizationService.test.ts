// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => '/tmp' },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn() }
}))
vi.mock('../ModelDownloadService', () => ({ getActiveModelId: vi.fn().mockReturnValue(null) }))
vi.mock('../SettingsService', () => ({ getSettings: () => ({ get: () => ({}) }) }))

import { NotePseudonymizationService } from '../NotePseudonymizationService'
import { TaskQueueService } from '../TaskQueueService'
import { NoteService } from '../NoteService'
import { NoteRepository } from '../../db/repositories/NoteRepository'
import { applyTestSchema } from '../../db/__tests__/test-utils'
import type { DetectEntitiesInput } from '../../ml/detectEntities'
import type { MergedEntity } from '../../../shared/types/NerTypes'
import type { NotePseudonymizeState } from '../../../shared/types/Note'

const flush = (ms = 30): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

describe('NotePseudonymizationService (#265)', () => {
  let db: Database.Database
  let dir: string
  let queue: TaskQueueService
  let service: NotePseudonymizationService
  let notes: NoteService
  let states: NotePseudonymizeState[]
  let inputs: Array<{ path: string; mode: number; segments: string[] }>
  /** Läuft während der Erkennung. */
  let during: (input: DetectEntitiesInput) => Promise<void> | void

  const files = (): string[] =>
    existsSync(join(dir, 'transcripts')) ? readdirSync(join(dir, 'transcripts')) : []

  async function detect(input: DetectEntitiesInput): Promise<MergedEntity[]> {
    const written = JSON.parse(readFileSync(input.transcriptPath, 'utf-8'))
    inputs.push({
      path: input.transcriptPath,
      mode: statSync(input.transcriptPath).mode & 0o777,
      segments: written.segments.map((s: { text: string }) => s.text)
    })
    await during(input)
    return input.segments.flatMap((segment, segmentIndex) =>
      ['Anna', 'Beat'].flatMap((text) => {
        const charStart = segment.text.indexOf(text)
        if (charStart < 0) return []
        const charEnd = charStart + text.length
        return [
          {
            text,
            type: 'PERSON' as const,
            source: 'ner' as const,
            segmentIndex,
            charStart,
            charEnd
          }
        ]
      })
    )
  }

  function add(id: string, text: string): void {
    new NoteRepository(db).insert(id, text, [])
  }

  async function run(id: string): Promise<NotePseudonymizeState> {
    expect(service.start(id)).toEqual({ ok: true })
    await flush(80)
    return service.state(id)
  }

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    dir = mkdtempSync(join(tmpdir(), 'note-pseudo-'))
    queue = new TaskQueueService(db)
    queue.start()
    states = []
    inputs = []
    during = () => {}
    service = new NotePseudonymizationService(db, {
      queue,
      detect,
      flush: async () => undefined,
      dataDir: () => dir,
      send: (state) => states.push(state)
    })
    notes = new NoteService(db)
  })

  afterEach(async () => {
    service.dispose()
    await queue.shutdown(500)
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('hält Zeit und NER-Modell des Laufs fest, ohne Lauf nichts', async () => {
    add('n1', 'Anna war da')
    add('n2', 'Beat')
    await run('n1')

    expect(notes.get('n1')).toMatchObject({
      processedAt: expect.any(String),
      processedWithModels: { asr: null, diarization: null, summarization: null }
    })
    expect(notes.get('n2')).toMatchObject({ processedAt: null, processedWithModels: null })
  })

  it('setzt Platzhalter, markiert geprüft und entfernt die Datei', async () => {
    add('n', '😀 Anna\n\nHier Beat')
    expect(await run('n')).toMatchObject({ state: 'done', count: 2, added: 2, textChanged: false })
    const note = notes.get('n')!
    expect(note).toMatchObject({ unchecked: false, rev: 2, text: '😀 Anna\n\nHier Beat' })
    expect(notes.listItem('n')).toMatchObject({
      heading: '😀 Anna',
      headingPseudo: '😀 [PERSON 1]',
      excerptPseudo: 'Hier [PERSON 2]',
      wordCount: expect.any(Number),
      anonymizationCount: 2
    })
    expect(inputs[0]).toMatchObject({ mode: 0o600, segments: ['   Anna', '', 'Hier Beat'] })
    expect(inputs[0].path).toMatch(/transcripts\/[0-9a-f-]{36}\.json$/)
    expect(files()).toEqual([])
    expect(states.map((s) => s.state)).toEqual(['waiting', 'running', 'done'])
    expect(JSON.stringify(states)).not.toContain('Anna')

    // Zweiter Lauf ohne Neues: kein neuer Stand
    expect(await run('n')).toMatchObject({ state: 'done', added: 2 - 2 })
    expect(notes.get('n')!.rev).toBe(2)
  })

  it('unsichtbare Zeichen zerteilen keinen Namen und verschieben keine Fundstelle', async () => {
    const odd = '\u200b\u200c\ufe0f\ufeff'
    add('n', `✔️✔️✔️✔️✔️ Anruf an Be\u200bat wegen Termin\n${odd}\u2028 An\u00adna`)
    await run('n')

    expect(inputs[0].segments).toEqual(['✔✔✔✔✔ Anruf an Beat wegen Termin', '  Anna'])
    const note = new NoteRepository(db).find('n')!
    expect(note.pseudoText).toContain('an [PERSON 1] wegen')
    expect(note.pseudoText).toContain(`${odd}\u2028 [PERSON 2]`)
    expect(Object.values(notes.get('n')!.entityMap!).map((e) => e.original)).toEqual([
      'Be\u200bat',
      'An\u00adna'
    ])
  })

  it('nur Platzhalter-Aktionen lassen «geprüft», geänderter Klartext nicht', async () => {
    add('n', 'Anna')
    await run('n')
    const text = { type: 'doc' as const, content: [{ type: 'paragraph' as const, content: [] }] }
    const note = notes.get('n')!
    notes.save({
      id: 'n',
      baseRev: note.rev,
      document: {
        ...text,
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Anna' }] }]
      },
      entityMap: {}
    })
    expect(notes.get('n')).toMatchObject({ unchecked: false, document: null, rev: note.rev + 1 })
    notes.save({ id: 'n', baseRev: note.rev + 1, text: 'Anna!' })
    expect(notes.get('n')!.unchecked).toBe(true)
  })

  it('Änderung während des Laufs: nur unveränderte Zeilen, weiterhin ungeprüft', async () => {
    add('n', 'Anna\nBeat')
    during = () => {
      notes.save({ id: 'n', baseRev: 1, text: 'neu\nAnna\nBeat kam' })
    }
    expect(await run('n')).toMatchObject({ state: 'done', count: 1, textChanged: true })
    const note = notes.get('n')!
    expect(note).toMatchObject({ text: 'neu\nAnna\nBeat kam', unchecked: true })
    expect(Object.values(note.entityMap!).map((e) => e.original)).toEqual(['Anna'])
  })

  it('eine Änderung, die nur vor dem Speichern ankommt, wird mitgenommen', async () => {
    add('n', 'Anna')
    let calls = 0
    service.dispose()
    service = new NotePseudonymizationService(db, {
      queue,
      detect,
      dataDir: () => dir,
      send: () => {},
      flush: async () => {
        if (++calls === 2) notes.save({ id: 'n', baseRev: 1, text: 'Anna\nnoch getippt' })
      }
    })
    expect(await run('n')).toMatchObject({ state: 'done', textChanged: true })
    expect(notes.get('n')).toMatchObject({ text: 'Anna\nnoch getippt', unchecked: true })
  })

  it('Löschen während des Laufs: Datei sofort weg, nichts gespeichert', async () => {
    add('n', 'Anna')
    let atDelete: string[] = []
    during = async ({ signal }) => {
      notes.delete('n')
      atDelete = files()
      signal?.throwIfAborted()
    }
    expect(await run('n')).toMatchObject({ state: 'idle' })
    expect(atDelete).toEqual([])
    expect(notes.get('n')).toBeNull()
    expect(states.at(-1)).toMatchObject({ noteId: 'n', state: 'idle' })
  })

  it('Fehler, Abbruch und Beenden entfernen die Datei und lassen die Notiz', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    add('n', 'Anna')
    during = () => {
      throw new Error('NER Fehler: Anna')
    }
    expect(await run('n')).toMatchObject({ state: 'failed', reason: 'failed' })
    expect(files()).toEqual([])
    expect(JSON.stringify(error.mock.calls)).not.toContain('Anna')

    const hang = ({ signal }: DetectEntitiesInput): Promise<void> =>
      new Promise((_resolve, reject) =>
        signal?.addEventListener('abort', () => reject(new Error('abort')))
      )
    during = hang
    expect(await run('n')).toMatchObject({ state: 'running' })
    service.cancel('n')
    expect(files()).toEqual([])
    await flush()
    expect(service.state('n').state).toBe('idle')

    await run('n')
    await queue.shutdown(500)
    expect(files()).toEqual([])
    expect(notes.get('n')).toMatchObject({ rev: 1, document: null, unchecked: true })
    error.mockRestore()
  })

  it('wartet während der Aufnahme und nennt den Grund', async () => {
    add('n', 'Anna')
    queue.setRecordingPause(true)
    expect(await run('n')).toMatchObject({ state: 'waiting', waitingFor: 'recording' })
    queue.setRecordingPause(false)
    await flush(80)
    expect(service.state('n').state).toBe('done')
    expect(states.map((s) => s.waitingFor)).toContain('processing')
  })

  it('unbekannte Notizen; eine leere läuft ohne Python-Prozess', async () => {
    add('leer', ' \n ')
    expect(service.start('weg')).toEqual({ ok: false, reason: 'not-found' })
    expect(await run('leer')).toMatchObject({ state: 'done', count: 0 })
    expect(inputs).toEqual([])
  })

  it('nach einem Abbruch startet sofort ein neuer Lauf', async () => {
    add('n', 'Anna')
    let calls = 0
    during = ({ signal }) =>
      ++calls > 1
        ? undefined
        : new Promise((_resolve, reject) =>
            signal?.addEventListener('abort', () => reject(new Error('abort')))
          )
    await run('n')
    service.cancel('n')
    expect(await run('n')).toMatchObject({ state: 'done', count: 1 })
    expect(files()).toEqual([])
  })
})
