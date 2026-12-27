import { sessionTitleIn } from '../../viewMode/sessionText'
import { formatSwissDate } from '../../../../shared/utils/calendar-date'
import type { SessionStatus, SessionType } from '../../../../shared/types/Session'
import type { ViewMode } from '../../../../shared/types/ViewMode'

/** Texte zu verknüpften Sitzungen und PDF-Dokumenten (#279). */

const STATUS_LABELS: Record<Exclude<SessionStatus, 'review'>, string> = {
  recording: 'Aufnahme läuft',
  queued: 'Wartet auf Verarbeitung',
  processing: 'Wird verarbeitet',
  error: 'Fehlgeschlagen'
}

export function entryKind(type: SessionType): 'Sitzung' | 'PDF-Dokument' {
  return type === 'pdf' ? 'PDF-Dokument' : 'Sitzung'
}

/** Titel nur in der gewählten Ansicht: der Klartexttitel erscheint sonst nirgends. */
export function entryTitle(
  entry: { title: string; titlePlain?: string },
  viewMode: ViewMode
): string {
  const title = sessionTitleIn(entry, viewMode)
  return title.trim().length > 0 ? title : 'Unbenannter Eintrag'
}

/** «Sitzung · 12.03.2026», unfertige mit ihrem Stand. */
export function entryDetail(entry: {
  type: SessionType
  status: SessionStatus
  sortDay: string
}): string {
  const status = entry.status === 'review' ? '' : STATUS_LABELS[entry.status]
  return [entryKind(entry.type), formatSwissDate(entry.sortDay), status].filter(Boolean).join(' · ')
}
