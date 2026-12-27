// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import Database from 'better-sqlite3'
import { applyTestSchema } from './test-utils'
import { LiteratureRepository, type LiteraturePart } from '../repositories/LiteratureRepository'
import { RecentRepository } from '../repositories/RecentRepository'

const BOTH = ['text', 'ocr'] as const

describe('LiteratureRepository', () => {
  let db: Database.Database
  let repo: LiteratureRepository

  beforeEach(() => {
    db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    repo = new LiteratureRepository(db)
  })

  afterEach(() => db.close())

  function create(id: string, at = '2026-01-01T00:00:00Z'): void {
    repo.create(
      { id, format: 'pdf', fileName: `${id}.pdf`, title: `Titel ${id}`, author: '', year: null },
      new Date(at)
    )
  }

  function claim(id: string, gen: number): LiteraturePart {
    const part = repo.claimNextPart(id, gen, BOTH)
    if (!part) throw new Error('no pending part')
    return part
  }

  /** Builds and publishes the current build with one state per part. */
  function build(id: string, states: ('done' | 'empty' | 'blank' | 'failed')[]): void {
    const gen = repo.get(id)!.buildGen!
    repo.startBuild(id, gen, states.length, 'text')
    states.forEach((state, ord) => {
      const text = state === 'done' ? `Seite ${ord} hat Text` : ''
      expect(repo.finishPart(claim(id, gen), { state, text })).toBe(true)
    })
  }

  it('legt ein Werk mit wartendem Bauauftrag an', () => {
    create('w1')
    expect(repo.get('w1')).toMatchObject({ textGen: 0, buildGen: 1, buildMode: 'auto' })
    expect(repo.findRef('w1')).toEqual({ id: 'w1', title: 'Titel w1', author: '', year: null })
  })

  it('listet die jüngsten zuerst und ändert nur die genannten Angaben', () => {
    create('w1', '2026-01-01T00:00:00Z')
    create('w2', '2026-01-02T00:00:00Z')
    expect(repo.list().map((work) => work.id)).toEqual(['w2', 'w1'])
    expect(repo.updateMeta('w1', { author: 'Autorin', year: 1987 })).toBe(true)
    expect(repo.get('w1')).toMatchObject({ title: 'Titel w1', author: 'Autorin', year: 1987 })
    expect(repo.updateMeta('w1', { year: null })).toBe(true)
    expect(repo.get('w1')!.year).toBeNull()
  })

  it('nextWork: Textschritte vor Texterkennung, sonst nach Wartezeit', () => {
    create('scan', '2026-01-01T00:00:00Z')
    create('article', '2026-01-02T00:00:00Z')
    create('later', '2026-01-03T00:00:00Z')
    repo.startBuild('scan', 1, 2, 'ocr')
    expect(repo.nextWork(true)!.id).toBe('article')
    expect(repo.nextWork(false)!.id).toBe('article')
    repo.markDeleting('article')
    repo.markDeleting('later')
    expect(repo.nextWork(true)!.id).toBe('scan')
    expect(repo.nextWork(false)).toBeNull()
  })

  it('nextWork: ein fertiger, noch nicht veröffentlichter Bau kommt wieder', () => {
    create('w1')
    build('w1', ['done'])
    expect(repo.nextWork(false)!.id).toBe('w1')
    repo.publish('w1')
    expect(repo.nextWork(true)).toBeNull()
  })

  it('zählt den Versuch vor dem Schritt und gibt ihn beim Abbruch zurück', () => {
    create('w1')
    repo.startBuild('w1', 1, 2, 'text')
    const first = claim('w1', 1)
    expect(first).toMatchObject({ ord: 0, attempts: 1 })
    repo.releasePart(first)
    expect(claim('w1', 1)).toMatchObject({ ord: 0, attempts: 1 })
    expect(claim('w1', 1)).toMatchObject({ ord: 0, attempts: 2 })
    expect(claim('w1', 1)).toMatchObject({ ord: 1, attempts: 1 })
    expect(repo.partsOf('w1', 1)[0]!.state).toBe('failed')
  })

  it('gibt eine Datei nach zwei Öffnungsversuchen ohne Ende auf', () => {
    create('w1')
    expect(repo.claimOpen('w1', 1)).toBe(true)
    repo.releaseOpen('w1', 1)
    expect(repo.claimOpen('w1', 1)).toBe(true)
    expect(repo.claimOpen('w1', 1)).toBe(true)
    expect(repo.claimOpen('w1', 1)).toBe(false)
    expect(repo.get('w1')).toMatchObject({ buildGen: null, buildError: 'crashed' })
  })

  it('reicht eine Seite ohne Text mit neuem Zähler an die Texterkennung weiter', () => {
    create('w1')
    repo.startBuild('w1', 1, 1, 'text')
    repo.finishPart(claim('w1', 1), { state: 'pending', method: 'ocr', text: 'Stempel' })
    expect(repo.partsOf('w1', 1)[0]).toMatchObject({
      method: 'ocr',
      state: 'pending',
      attempts: 0,
      text: 'Stempel'
    })
    expect(repo.progress('w1', 1)).toEqual({ done: 0, total: 1 })
  })

  it('publish ersetzt die alte Fassung und zählt', () => {
    create('w1')
    repo.startBuild('w1', 1, 1, 'text')
    expect(repo.publish('w1')).toBe('not-ready')
    repo.finishPart(claim('w1', 1), { state: 'done', text: 'alt' })
    expect(repo.publish('w1')).toBe('published')

    repo.queueBuild('w1', 'ocr')
    repo.setToc('w1', 2, [{ level: 1, title: 'Kapitel', part: 0, para: 0 }])
    expect(repo.publish('w1')).toBe('not-ready')
    build('w1', ['done', 'empty', 'blank', 'failed'])
    expect(repo.publish('w1')).toBe('published')
    expect(repo.get('w1')).toMatchObject({
      textGen: 2,
      partCount: 4,
      textlessCount: 1,
      failedCount: 1,
      wordCount: 4,
      buildGen: null,
      buildMode: 'ocr',
      buildError: null
    })
    expect(repo.partsOf('w1', 1)).toEqual([])
  })

  it('ein neuer Bau ohne Text lässt den bisherigen Text stehen', () => {
    create('w1')
    build('w1', ['done'])
    repo.publish('w1')
    repo.queueBuild('w1', 'ocr')
    build('w1', ['empty'])
    expect(repo.publish('w1')).toBe('no-text')
    expect(repo.get('w1')).toMatchObject({ textGen: 1, buildGen: null, buildError: 'no-text' })
    expect(repo.partsOf('w1', 1)).toHaveLength(1)
    expect(repo.partsOf('w1', 2)).toEqual([])
  })

  it('ein erster Bau ohne Text wird veröffentlicht', () => {
    create('w1')
    build('w1', ['empty', 'blank'])
    expect(repo.publish('w1')).toBe('published')
    expect(repo.get('w1')).toMatchObject({ textGen: 1, wordCount: 0, textlessCount: 1 })
  })

  it('queueBuild ersetzt den laufenden Bau durch eine höhere Fassung', () => {
    create('w1')
    repo.startBuild('w1', 1, 2, 'text')
    expect(repo.queueBuild('w1', 'ocr')).toBe(2)
    expect(repo.partsOf('w1', 1)).toEqual([])
    expect(repo.queueBuild('nichts', 'auto')).toBeNull()
  })

  it('queueRetry kopiert fertige Seiten und das Inhaltsverzeichnis', () => {
    create('w1')
    repo.setToc('w1', 1, [{ level: 1, title: 'Kapitel', part: 1, para: 0 }])
    build('w1', ['done', 'failed'])
    repo.publish('w1')
    expect(repo.queueRetry('w1')).toBe(2)
    expect(repo.partsOf('w1', 2).map((p) => [p.state, p.text])).toEqual([
      ['done', 'Seite 0 hat Text'],
      ['pending', '']
    ])
    expect(claim('w1', 2)).toMatchObject({ ord: 1, attempts: 1 })
    expect(repo.tocOf('w1', 2)).toEqual(repo.tocOf('w1', 1))
  })

  it('queueRetry ohne gescheiterte Seiten baut alles neu', () => {
    create('w1')
    repo.failBuild('w1', 1, 'damaged')
    expect(repo.queueRetry('w1')).toBe(1)
    expect(repo.get('w1')).toMatchObject({ buildGen: 1, buildError: null })
    expect(repo.hasParts('w1', 1)).toBe(false)
  })

  it('ein spätes Ergebnis trifft nach einem Neubau keine andere Seite', () => {
    create('w1')
    repo.startBuild('w1', 1, 1, 'text')
    const stale = claim('w1', 1)
    repo.queueBuild('w1', 'auto')
    repo.startBuild('w1', 2, 1, 'text')
    expect(repo.partsOf('w1', 2)[0]!.id).toBe(stale.id)
    expect(repo.finishPart(stale, { state: 'done', text: 'veraltet' })).toBe(false)
    repo.releasePart(stale)
    expect(repo.partsOf('w1', 2)[0]).toMatchObject({ state: 'pending', text: '', attempts: 0 })
  })

  it('ein markiertes Werk ist unsichtbar, geleert und ohne Verweise', () => {
    create('w1')
    repo.startBuild('w1', 1, 1, 'text')
    const part = claim('w1', 1)
    new RecentRepository(db).touch({ kind: 'literature', id: 'w1' })
    expect(repo.markDeleting('w1')).toBe(true)
    expect(repo.markDeleting('w1')).toBe(false)

    expect(repo.finishPart(part, { state: 'done', text: 'zu spät' })).toBe(false)
    expect(repo.get('w1')).toBeNull()
    expect(repo.findRef('w1')).toBeNull()
    expect(repo.list()).toEqual([])
    expect(repo.nextWork(true)).toBeNull()
    expect(repo.partsOf('w1', 1)).toEqual([])
    expect(repo.queueBuild('w1', 'auto')).toBeNull()
    expect(repo.updateMeta('w1', { title: 'x' })).toBe(false)
    expect(new RecentRepository(db).list()).toEqual([])
    expect(db.prepare('SELECT title, file_name FROM literature_works').get()).toEqual({
      title: '',
      file_name: ''
    })
    expect(repo.ids()).toEqual(['w1'])
    expect(repo.markedIds()).toEqual(['w1'])

    repo.finishDeletion('w1')
    expect(repo.ids()).toEqual([])
    expect(db.prepare('SELECT COUNT(*) FROM literature_parts').pluck().get()).toBe(0)
  })
})
