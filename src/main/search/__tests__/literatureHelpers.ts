import type Database from 'better-sqlite3'
import { LiteratureRepository } from '../../db/repositories/LiteratureRepository'

/** Works with published text for the search tests. */

export function buildText(db: Database.Database, id: string, pages: string[]): void {
  const repo = new LiteratureRepository(db)
  const gen = repo.get(id)!.buildGen!
  repo.startBuild(id, gen, pages.length, 'text')
  for (const text of pages) {
    const part = repo.claimNextPart(id, gen, ['text'])!
    repo.finishPart(part, { state: text === '' ? 'blank' : 'done', text })
  }
  repo.publish(id)
}

export function addWorkAt(
  db: Database.Database,
  id: string,
  title: string,
  pages: string[],
  createdAt?: Date
): void {
  new LiteratureRepository(db).create(
    { id, format: 'pdf', fileName: `${id}.pdf`, title, author: '', year: null },
    createdAt
  )
  buildText(db, id, pages)
}

export function addWork(db: Database.Database, id: string, pages: string[]): void {
  addWorkAt(db, id, `Titel ${id}`, pages)
}

/** Pages of 150 words each, so that every page is about one section. */
export function longPages(n: number, word: string): string[] {
  return Array.from({ length: n }, (_, i) =>
    `${word} Seite ${i}: ${'Ein Satz mit einigen Wörtern über den Alltag. '.repeat(25)}`.trim()
  )
}
