// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

vi.mock('electron', () => ({
  app: { isPackaged: false },
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] }
}))

import { applyTestSchema } from '../../db/__tests__/test-utils'
import { LiteratureRepository } from '../../db/repositories/LiteratureRepository'
import { SessionRepository } from '../../db/repositories/SessionRepository'
import { SessionDossierRepository } from '../../db/repositories/SessionDossierRepository'
import { DossierService } from '../../services/DossierService'
import { AiConnectionService } from '../../ai/AiConnectionService'
import { AiLiteratureService, AI_SEARCH_WAIT_MS } from '../../ai/AiLiteratureService'
import { LiteratureSearch } from '../../search/LiteratureSearch'
import { createScopedSearch } from '../../search/scopedSearch'
import { VectorStore } from '../../search/VectorStore'
import { indexLiterature } from '../../search/__tests__/literatureIndexing'
import { fakeEmbed, TEST_MODEL } from '../../search/__tests__/semanticHelpers'
import { LiteratureImport } from '../LiteratureImport'
import { LiteratureLinkService } from '../LiteratureLinkService'
import { LiteratureProcessor } from '../LiteratureProcessor'
import { LiteratureService } from '../LiteratureService'
import { literatureFilePath } from '../literatureFiles'
import { getReader } from '../readers'
import { epub } from '../readers/epub/__tests__/epubFixtures'
import { makePdf } from './pdfFixtures'

// One way through the whole Epic for every format (#286 PC2): import, publish,
// index, search, link, dossier search, AI reading and removal.

const sentence = (word: string): string =>
  `Der Begriff ${word} beschreibt, wie Kinder in belastenden Lagen Nähe und Schutz suchen.`

const xhtml = (word: string): string =>
  `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Kapitel</h1><p>${sentence(word)}</p></body></html>`

const FORMATS = [
  {
    name: 'PDF',
    fileName: 'artikel.pdf',
    format: 'pdf',
    word: 'Bindungsmuster',
    content: () => makePdf([[{ text: sentence('Bindungsmuster'), y: 500 }]])
  },
  {
    name: 'scanned PDF',
    fileName: 'scan.pdf',
    format: 'pdf',
    word: 'Affektspiegelung',
    content: () => makePdf([[]])
  },
  {
    name: 'EPUB',
    fileName: 'buch.epub',
    format: 'epub',
    word: 'Mentalisierung',
    content: () => epub({}, [{ name: 'OEBPS/a.xhtml', data: xhtml('Mentalisierung') }])
  }
] as const

let cleanup: (() => Promise<void>) | null = null
afterEach(async () => {
  await cleanup?.()
  cleanup = null
})

describe.each(FORMATS)('Fachliteratur: $name', ({ fileName, format, word, content }) => {
  it('passes from import to removal', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'literature-format-test-'))
    const literatureDir = join(dir, 'literature')
    const source = join(dir, fileName)
    writeFileSync(source, content())
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    const repository = new LiteratureRepository(db)
    const processor = new LiteratureProcessor({
      repository,
      literatureDir,
      getReader,
      recognizer: {
        available: async () => true,
        recognize: async () => ({ text: sentence(word), blank: false })
      },
      isRecording: () => false,
      hasActiveWork: () => false,
      isVectorPhaseRunning: () => false,
      ready: Promise.resolve(),
      onProgress: () => {},
      onChanged: () => {},
      onTextChanged: () => {},
      totalMemBytes: 16 * 1024 ** 3
    })
    cleanup = async () => {
      await processor.stop()
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }

    const importer = new LiteratureImport({
      repository,
      literatureDir,
      getReader,
      changed: () => {},
      wake: () => processor.wake()
    })
    const imported = await importer.import([source])
    expect(imported.failed).toEqual([])
    const [{ id, format: storedFormat }] = repository.list()
    expect(storedFormat).toBe(format)

    processor.start()
    await vi.waitFor(() => expect(repository.get(id)!.buildGen).toBeNull(), { timeout: 5_000 })
    expect(repository.get(id)).toMatchObject({ buildError: null, failedCount: 0 })
    const service = new LiteratureService(db, {
      literatureDir,
      processor,
      openPath: async () => '',
      searchModelId: () => TEST_MODEL.modelId
    })
    expect(
      service
        .text(id)!
        .parts.map((part) => part.text)
        .join('\n')
    ).toContain(word)

    const { store } = await indexLiterature(db)
    const semantic = {
      embedQuery: async (text: string) => fakeEmbed(text),
      getState: () => ({ phase: 'ready' as const, reason: null }),
      resolveModel: () => TEST_MODEL,
      store
    }
    const scoped = createScopedSearch(db, {
      worker: { touchUserSearch: () => {} },
      literatureStore: store,
      semanticDeps: { ...semantic, store: new VectorStore(db) }
    })
    const hits = async (scope: Parameters<typeof scoped.query>[0]['scope']): Promise<string[]> => {
      const answer = await scoped.semantic({ requestId: 1, query: word, scope })
      return (answer.literature?.works ?? [])
        .filter((work) => work.hits.some((hit) => hit.field === 'body'))
        .map((work) => work.id)
    }
    expect(await hits({ kind: 'library' })).toEqual([id])
    expect(await hits({ kind: 'work', workId: id })).toEqual([id])

    const created = new DossierService(db).create({ firstName: 'Vera', lastName: 'Test' })
    if (!created.ok) throw new Error(created.reason)
    const { dossier } = created
    expect(await hits({ kind: 'dossier', dossierId: dossier.id })).toEqual([])

    const sessions = new SessionRepository(db)
    const session = sessions.create({ title: 'Sitzung', type: 'audio' })
    sessions.update(session.id, { status: 'review' })
    new SessionDossierRepository(db).assign(session.id, dossier.id, new Date().toISOString())
    const links = new LiteratureLinkService(db)
    expect(links.link(id, { kind: 'session', id: session.id })).toEqual({ ok: true })
    expect(await hits({ kind: 'dossier', dossierId: dossier.id })).toEqual([id])
    expect(links.link(id, { kind: 'dossier', id: dossier.id })).toEqual({ ok: true })
    expect(service.listForDossier(dossier.id)).toEqual([
      expect.objectContaining({ id, direct: true })
    ])

    const accepted = new AiConnectionService(db).accept('claude-desktop', 'Praxis', [
      { dossierId: dossier.id, right: 'read' }
    ])
    if (!accepted.ok) throw new Error(accepted.reason)
    const connection = accepted.connection.id
    const searcher = new LiteratureSearch({ db, semantic })
    const ai = new AiLiteratureService(db, () => searcher)
    expect(ai.works(connection, dossier.publicId, 1)!.items.map((item) => item.id)).toEqual([id])
    const read = ai.read(connection, id, { kind: 'whole', teil: 1, explicit: false }, null)
    expect(read).toMatchObject({ kind: 'text', text: expect.stringContaining(word) })
    const scan = await ai.scan(
      connection,
      { query: word, publicId: dossier.publicId, workId: null },
      performance.now() + AI_SEARCH_WAIT_MS
    )
    if (typeof scan === 'string') throw new Error(scan)
    const result = ai.searchResult(connection, scan)
    if (typeof result === 'string') throw new Error(result)
    expect(result.works.map((work) => work.id)).toEqual([id])
    expect(result.works[0].places[0].text).toContain(word)

    const file = literatureFilePath(repository.get(id)!, literatureDir)
    expect(existsSync(file)).toBe(true)
    expect(service.delete(id)).toEqual({ ok: true })
    expect(existsSync(file)).toBe(false)
    expect(repository.ids()).toEqual([])
    expect(await hits({ kind: 'library' })).toEqual([])
    expect(await hits({ kind: 'dossier', dossierId: dossier.id })).toEqual([])
    expect(ai.read(connection, id, { kind: 'whole', teil: 1, explicit: false }, null)).toEqual({
      kind: 'not-found'
    })
    expect(ai.works(connection, dossier.publicId, 1)!.total).toBe(0)
    expect(sessions.findById(session.id)).toBeTruthy()
  })
})
