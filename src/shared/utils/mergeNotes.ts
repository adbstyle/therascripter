import type { TimelineEntry } from '../types/Dossier'
import type { NoteListItem, TimelineItem } from '../types/Note'

const rank = (item: TimelineItem): number =>
  item.type === 'note' ? 1 : item.type === 'pdf' ? 2 : 0

/**
 * Verlauf eines Patientendossiers mit Notizen (#265 AK 2): jüngster Tag zuerst,
 * am selben Tag Sitzungen, Notizen, PDF-Dokumente. Beide Listen kommen fertig
 * sortiert; die Reihenfolge darin bleibt. Tage rechnet nur der Main-Prozess.
 */
export function mergeTimeline(entries: TimelineEntry[], notes: NoteListItem[]): TimelineItem[] {
  return [...entries, ...notes].sort(
    (a, b) => b.sortDay.localeCompare(a.sortDay) || rank(a) - rank(b)
  )
}
