import { describe, it, expect } from 'vitest'
import { mergeTimeline } from '../mergeNotes'
import type { TimelineEntry } from '../../types/Dossier'
import type { NoteListItem } from '../../types/Note'

describe('mergeTimeline (#265)', () => {
  it('jüngster Tag zuerst; am selben Tag Sitzungen, Notizen, PDFs', () => {
    const entry = (id: string, type: string, sortDay: string): TimelineEntry =>
      ({ id, type, sortDay }) as TimelineEntry
    const note = (id: string, sortDay: string): NoteListItem =>
      ({ id, type: 'note', sortDay }) as NoteListItem
    const merged = mergeTimeline(
      [entry('s', 'audio', '2026-02-02'), entry('p', 'pdf', '2026-02-02')],
      [note('neu', '2026-03-01'), note('n', '2026-02-02')]
    )
    expect(merged.map((item) => item.id)).toEqual(['neu', 's', 'n', 'p'])
  })
})
