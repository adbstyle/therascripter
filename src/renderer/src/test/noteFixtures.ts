import type { Note, NoteListItem } from '../../../shared/types/Note'

export function makeNote(overrides: Partial<Note> = {}): Note {
  return {
    id: 'n1',
    text: 'Verlauf Januar\nZweite Zeile',
    document: null,
    entityMap: null,
    unchecked: true,
    title: null,
    titleSnapshot: null,
    rev: 2,
    createdAt: '2026-11-05T09:00:00.000Z',
    updatedAt: '2026-11-05T09:00:00.000Z',
    processedAt: null,
    processedWithModels: null,
    dossiers: [],
    ...overrides
  }
}

export function makeNoteListItem(overrides: Partial<NoteListItem> = {}): NoteListItem {
  return {
    id: 'n1',
    type: 'note',
    titled: false,
    heading: 'Verlauf Januar',
    excerpt: 'Zweite Zeile',
    headingPseudo: 'Verlauf Januar',
    excerptPseudo: 'Zweite Zeile',
    wordCount: 4,
    anonymizationCount: 0,
    unchecked: true,
    createdAt: '2026-11-05T09:00:00.000Z',
    updatedAt: '2026-11-05T09:00:00.000Z',
    sortDay: '2026-11-05',
    dossiers: [],
    ...overrides
  }
}
