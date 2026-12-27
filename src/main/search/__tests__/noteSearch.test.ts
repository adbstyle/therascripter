import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type Database from 'better-sqlite3'
import { SearchService } from '../SearchService'
import { SearchIndexService } from '../SearchIndexService'
import { VectorStore } from '../VectorStore'
import { NoteVectorStore } from '../NoteVectorStore'
import { onNoteIndexed } from '../noteIndex'
import { NoteService } from '../../services/NoteService'
import { onNotesDeleted } from '../../services/ChangeEvents'
import { addIndexedSession, createSearchTestDb, indexAll } from './helpers'
import { TEST_MODEL, fakeEmbed } from './semanticHelpers'
import type { SearchQueryInput, SearchScope } from '../../../shared/types/Search'

// #265 AK 6: Notizen in der exakten Suche und in der Suche nach Bedeutung.

describe('search finds notes (#265)', () => {
  let db: Database.Database
  let notes: NoteService
  let index: SearchIndexService
  let service: SearchService
  let noteStore: NoteVectorStore
  let cleanup: Array<() => void>
  let embedded: string[]

  beforeEach(async () => {
    db = createSearchTestDb()
    const docs = new Map<string, unknown>()
    addIndexedSession(db, docs, { id: 's1', title: 'Erste' }, [
      { speaker: 'A', text: 'Ich schlafe schlecht und wache nachts oft auf.' }
    ])
    db.prepare(
      `INSERT INTO dossiers (id, first_name, last_name, first_name_norm, last_name_norm, created_at, updated_at)
       VALUES ('d1', 'Anna', 'Muster', 'anna', 'muster', 'x', 'x')`
    ).run()
    embedded = []
    index = new SearchIndexService(db, {
      now: () => Date.now() + 60_000,
      readDocument: (p) => docs.get(p),
      vectors: {
        resolveModel: () => TEST_MODEL,
        isProcessingActive: () => false,
        embedDocuments: async (texts) => {
          embedded.push(...texts)
          return texts.map((t) => fakeEmbed(t))
        }
      }
    })
    indexAll(index)
    noteStore = new NoteVectorStore(db)
    cleanup = [
      onNoteIndexed((id) => noteStore.refreshSession(id)),
      onNotesDeleted((ids) => ids.forEach((id) => noteStore.removeSession(id)))
    ]
    notes = new NoteService(db)
    service = new SearchService(db, {
      semantic: {
        embedQuery: async (t) => fakeEmbed(t),
        getState: () => ({ phase: 'ready', reason: null }),
        store: new VectorStore(db),
        noteStore,
        resolveModel: () => TEST_MODEL,
        threshold: 0.2
      }
    })
  })

  afterEach(() => {
    cleanup.forEach((off) => off())
    db.close()
  })

  function write(text: string, dossierId?: string): string {
    const note = notes.create(dossierId)!
    notes.save({ id: note.id, text, baseRev: note.rev })
    return note.id
  }

  const input = (query: string, scope: SearchScope = { kind: 'all' }): SearchQueryInput => ({
    requestId: 1,
    query,
    scope
  })

  const TEXT = 'Verlaufsnotiz\n\nDer Zürcher Kletterkurs hilft gegen die Höhenangst.'

  it('finds a note by its own title, never by meaning, and forgets it when cleared', async () => {
    const id = write(TEXT)
    notes.setTitle(id, 'Standortgespräch Quitte')
    const [result] = service.query(input('standortgespraech')).results
    expect(result).toMatchObject({
      id,
      title: 'Standortgespräch Quitte',
      titlePlain: 'Standortgespräch Quitte'
    })
    expect(result.hits[0]).toMatchObject({ field: 'title', focus: { kind: 'title' } })
    await index.runVectorPhaseToEnd()
    expect(embedded).not.toContain('Standortgespräch Quitte')
    expect(
      db
        .prepare('SELECT COUNT(*) FROM note_chunks WHERE para_from IS NULL AND vec IS NOT NULL')
        .pluck()
        .get()
    ).toBe(0)
    notes.setTitle(id, '  ')
    expect(service.query(input('standortgespraech')).results).toEqual([])
    expect(service.query(input('kletterkurs')).results[0].title).toBe('Verlaufsnotiz')
  })

  it('finds a saved note at once, with its place in the whole text', () => {
    const id = write(TEXT)
    const [result] = service.query(input('kletterkurs zuercher')).results
    expect(result).toMatchObject({ id, type: 'note', title: 'Verlaufsnotiz' })
    const { focus, snippet } = result.hits[0]
    expect(focus.kind).toBe('hit')
    if (focus.kind !== 'hit') return
    const [{ p, s, e }] = focus.ranges!
    expect(TEXT.split('\n')[p].slice(s, e)).toBe('Zürcher')
    expect(focus.anchor).toBe('Zürcher')
    expect(snippet.marks.length).toBe(2)
    expect(service.query(input('zz')).results).toEqual([])
  })

  it('names a note with placeholders in both views', () => {
    const note = notes.create()!
    notes.save({
      id: note.id,
      baseRev: note.rev,
      document: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'placeholderChip',
                attrs: {
                  entityId: 'person-1',
                  type: 'PERSON',
                  number: 1,
                  source: 'manual',
                  original: 'Lukas'
                }
              },
              { type: 'text', text: ' klettert.' }
            ]
          }
        ]
      },
      entityMap: {}
    })
    expect(service.query(input('lukas')).results[0]).toMatchObject({
      title: '[PERSON 1] klettert.',
      titlePlain: 'Lukas klettert.'
    })
  })

  it('filters by dossier and ranks notes together with sessions', () => {
    const inside = write('Sie schlafe wieder besser.', 'd1')
    const outside = write('Ich schlafe durch.')
    const all = service.query(input('schlafe')).results.map((r) => r.id)
    expect(all.sort()).toEqual([inside, outside, 's1'].sort())
    const scoped = service.query(input('schlafe', { kind: 'dossier', dossierId: 'd1' }))
    expect(scoped.results.map((r) => r.id)).toEqual([inside])
  })

  it('keeps a note with an exact hit within the result limit', () => {
    const docs = new Map<string, unknown>()
    for (let i = 0; i < 120; i++) {
      addIndexedSession(db, docs, { id: `angst${i}`, title: `Sitzung ${i}` }, [
        { speaker: 'A', text: 'Die Angst war wieder Thema.' }
      ])
    }
    new SearchIndexService(db, {
      now: () => Date.now() + 60_000,
      readDocument: (p) => docs.get(p)
    }).runTextPhase(1000)
    const id = write('Angst vor der Prüfung')
    const answer = service.query(input('Angst'))
    expect(answer.results).toHaveLength(100)
    expect(answer.truncated).toBe(true)
    expect(answer.results[1].id).toBe(id)
    expect(answer.results[0].type).not.toBe('note')
  })

  it('leaves results without notes unchanged', () => {
    const before = service.query(input('schlafe'))
    write('Etwas ganz anderes.')
    expect(service.query(input('schlafe'))).toEqual(before)
  })

  it('embeds notes, finds them by meaning and keeps vectors of unchanged sections', async () => {
    const id = write('Die Ferien am Meer waren erholsam.', 'd1')
    await index.runVectorPhaseToEnd()
    const scoped = input('erholsam Ferien Strand', { kind: 'dossier', dossierId: 'd1' })
    const answer = await service.semantic(scoped)
    expect(answer.results.map((r) => r.id)).toEqual([id])
    expect(answer.results[0].hits[0].kind).toBe('semantic')
    expect(answer.results[0].hits[0].focus).toMatchObject({ kind: 'hit', paraFrom: 0 })

    const count = embedded.length
    notes.save({ id, text: 'Die Ferien am Meer waren erholsam.\n', baseRev: 2 })
    await index.runVectorPhaseToEnd()
    expect(embedded.length).toBe(count)
    expect(noteStore.has(id)).toBe(true)
  })

  it('drops a deleted note from memory and from the results', async () => {
    const id = write('Die Ferien am Meer waren erholsam.')
    await index.runVectorPhaseToEnd()
    await service.semantic(input('Ferien Meer'))
    expect(noteStore.has(id)).toBe(true)
    notes.delete(id)
    expect(noteStore.has(id)).toBe(false)
    expect((await service.semantic(input('Ferien Meer'))).results).toEqual([])
    expect(db.prepare('SELECT COUNT(*) FROM note_chunks').pluck().get()).toBe(0)
  })

  it('indexes notes carried over by the migration in the background', () => {
    db.prepare(
      `INSERT INTO notes (id, text, created_at, updated_at) VALUES ('old', 'Altbestand Wandern', 'x', 'x')`
    ).run()
    expect(service.query(input('wandern')).results).toEqual([])
    indexAll(index)
    expect(service.query(input('wandern')).results.map((r) => r.id)).toEqual(['old'])
  })
})
