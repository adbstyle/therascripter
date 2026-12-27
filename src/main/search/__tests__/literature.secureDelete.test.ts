// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

// #278 PC3: after removing a work, or replacing its text, the search index
// leaves nothing of the old text in the database file or the WAL.

const home = vi.hoisted(() => ({ path: '' }))
vi.mock('electron', () => ({
  app: { getPath: () => home.path },
  BrowserWindow: { getAllWindows: () => [] }
}))

import { initDatabase, getDatabase, closeDatabase } from '../../db/connection'
import { LiteratureIndexRepository } from '../../db/repositories/LiteratureIndexRepository'
import { LiteratureRepository } from '../../db/repositories/LiteratureRepository'
import { LiteratureService } from '../../literature/LiteratureService'
import { LiteratureIndex } from '../LiteratureIndex'
import { normalizeSearchText } from '../../../shared/utils/search-normalize'
import { addWork, buildText } from './literatureHelpers'
import { TEST_MODEL, fakeEmbed } from './semanticHelpers'

// Rare letters, so that their trigrams occur nowhere else
const MARKER = 'Qxzäjvyk'
const NORM = normalizeSearchText(MARKER)
const NEEDLES = [
  MARKER,
  NORM,
  ...Array.from({ length: NORM.length - 2 }, (_, i) => NORM.slice(i, i + 3))
]

describe('literature index — nothing recoverable (#278 PC 3)', () => {
  let dbPath: string
  let index: LiteratureIndex

  beforeEach(() => {
    home.path = mkdtempSync(join(tmpdir(), 'literature-secure-delete-'))
    dbPath = join(home.path, 'therascript.db')
    initDatabase(dbPath)
    index = new LiteratureIndex({
      db: getDatabase(),
      repo: new LiteratureIndexRepository(getDatabase()),
      resolveModel: () => TEST_MODEL,
      embedDocuments: async (texts) => texts.map((t) => fakeEmbed(t)),
      lastUserSearchAt: () => Number.NEGATIVE_INFINITY,
      onVectorsChanged: () => {},
      onChanged: () => {}
    })
  })

  afterEach(() => {
    closeDatabase()
    rmSync(home.path, { recursive: true, force: true })
  })

  function found(): string[] {
    const out: string[] = []
    for (const file of [dbPath, `${dbPath}-wal`]) {
      if (!existsSync(file)) continue
      const bytes = readFileSync(file)
      for (const needle of NEEDLES) if (bytes.includes(needle)) out.push(`${file}: ${needle}`)
    }
    return out
  }

  async function indexedWork(): Promise<void> {
    addWork(getDatabase(), 'w1', [`Ein Text über ${MARKER} und Schlaf.`])
    index.textSlice(() => true)
    expect(await index.vectorStep(() => false)).toBe('done')
    getDatabase().pragma('wal_checkpoint(TRUNCATE)')
    getDatabase().prepare('UPDATE literature_index SET vec_attempts = 0').run()
    expect(found().length).toBeGreaterThan(0)
  }

  it('after removing the work', async () => {
    await indexedWork()
    const service = new LiteratureService(getDatabase(), {
      literatureDir: join(home.path, 'literature'),
      processor: {
        stateOf: () => ({ state: 'ready' }),
        abortWork: () => {},
        wake: () => {}
      },
      openPath: async () => ''
    })
    expect(service.delete('w1')).toEqual({ ok: true })
    for (const table of ['literature_index', 'literature_index_text', 'literature_vectors']) {
      expect(getDatabase().prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get(), table).toBe(0)
    }
    expect(found()).toEqual([])
  })

  it('after a new generation of its text', async () => {
    await indexedWork()
    new LiteratureRepository(getDatabase()).queueBuild('w1', 'auto')
    buildText(getDatabase(), 'w1', ['Ein neuer Text ohne das Wort.'])
    index.textSlice(() => true)
    expect(found()).toEqual([])
  })
})
