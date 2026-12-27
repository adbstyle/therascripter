import type { ReactNode } from 'react'
import { BookOpen, FileText, Mic, NotebookPen, Trash2 } from 'lucide-react'
import { FULL_TIMESTAMP_FORMAT } from '../../utils/sessionDates'
import { tooltip } from '../tooltip/tooltip'

/**
 * Die eine Karte für Aufnahme, PDF-Dokument, Notiz und Werk — Liste
 * «Einträge», Verlauf im Patientendossier, Suche und Fachliteratur. Von oben:
 * Kopfzeile (Symbol, Titel, Zeit bzw. Papierkorb), Textzeile, Stand,
 * Fusszeile (Dossiers links, Dokumentdatum rechts). Alles unter dem Titel
 * steht bündig mit ihm (`ENTRY_INDENT`).
 */

export type EntryKind = 'audio' | 'pdf' | 'note' | 'work'

const ICONS = { audio: Mic, pdf: FileText, note: NotebookPen, work: BookOpen } as const

/** Symbol (w-4) + Abstand (gap-3) */
export const ENTRY_INDENT = 'pl-7'

interface EntryHeaderProps {
  kind: EntryKind
  /** Zugänglicher Name des Symbols. */
  kindLabel: string
  title: string
  titleId?: string
  /** Rechts: Zeit bzw. «REC». */
  children?: ReactNode
}

export function EntryHeader({
  kind,
  kindLabel,
  title,
  titleId,
  children
}: EntryHeaderProps): React.JSX.Element {
  const Icon = ICONS[kind]
  return (
    <div className="flex items-start gap-3">
      <Icon
        className="mt-0.5 h-4 w-4 shrink-0 text-text-tertiary"
        strokeWidth={1.75}
        role="img"
        aria-label={kindLabel}
      />
      <p id={titleId} className="min-w-0 flex-1 truncate text-sm font-semibold text-text-primary">
        {title}
      </p>
      {children}
    </div>
  )
}

/** Zeitpunkt der Aufnahme, des Imports bzw. des Erstellens. */
export function EntryTime({
  createdAt,
  text,
  className = ''
}: {
  createdAt: string
  /** Formatiert: `formatCardTimestamp` (Liste) bzw. `formatDatedTimestamp`. */
  text: string
  className?: string
}): React.JSX.Element {
  return (
    <time
      className={`block shrink-0 whitespace-nowrap text-xs text-text-tertiary ${className}`}
      dateTime={createdAt}
      title={FULL_TIMESTAMP_FORMAT.format(new Date(createdAt))}
    >
      {text}
    </time>
  )
}

interface EntryCardProps {
  kind: EntryKind
  kindLabel: string
  title: string
  createdAt: string
  timeText: string
  /** Ohne: die Karte ist nicht zu öffnen. */
  onOpen?: () => void
  /** Ohne: kein Papierkorb. */
  onDelete?: () => void
  deleteLabel: string
  /** Tooltip des Papierkorbs. */
  deleteTitle?: string
  /** Zusammenfassung bzw. Textanfang; leer: die Zeile entfällt. */
  text?: string
  /** Stand (Wörter, Verarbeitung, Fehler), bereits eingerückt. */
  status?: ReactNode
  /** Fusszeile links. */
  dossiers?: ReactNode
  /** Fusszeile rechts. */
  footerEnd?: ReactNode
  'data-session-id'?: string
  'data-anchor-id'?: string
}

export function EntryCard({
  kind,
  kindLabel,
  title,
  createdAt,
  timeText,
  onOpen,
  onDelete,
  deleteLabel,
  deleteTitle = 'Löschen',
  text,
  status,
  dossiers,
  footerEnd,
  'data-session-id': dataSessionId,
  'data-anchor-id': dataAnchorId
}: EntryCardProps): React.JSX.Element {
  return (
    <article
      className={`group relative rounded-lg border border-border bg-surface-0 px-4 py-3 transition-colors hover:border-border-strong has-[button:focus-visible]:border-primary ${onOpen ? 'hover:shadow-sm' : ''}`}
      data-session-id={dataSessionId}
      data-anchor-id={dataAnchorId}
      aria-label={`${kindLabel}: ${title}`}
    >
      {onOpen && (
        <button
          type="button"
          onClick={onOpen}
          aria-label={`${title} öffnen`}
          className="absolute inset-0 z-0 rounded-lg focus:outline-none"
        />
      )}

      <div className="pointer-events-none relative z-[1]">
        <EntryHeader kind={kind} kindLabel={kindLabel} title={title}>
          <div className="relative shrink-0 has-[button:focus-visible]:[&>time]:opacity-0">
            <EntryTime
              createdAt={createdAt}
              text={timeText}
              className={onDelete ? 'transition-opacity group-hover:opacity-0' : ''}
            />
            {onDelete && (
              <button
                type="button"
                className="pointer-events-auto absolute -right-1.5 -top-1.5 z-10 rounded p-1.5 text-text-tertiary opacity-0 transition-opacity hover:bg-error-bg hover:text-error-text focus-visible:opacity-100 group-hover:opacity-100"
                onClick={onDelete}
                aria-label={deleteLabel}
                {...tooltip(deleteTitle)}
              >
                <Trash2 className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
          </div>
        </EntryHeader>
        {text && (
          <p
            className={`mt-0.5 line-clamp-2 text-xs leading-snug text-text-secondary ${ENTRY_INDENT}`}
          >
            {text}
          </p>
        )}
      </div>

      {status}

      {/* Ohne z-index: sonst bildete die Zeile einen Stapelkontext und die
          offene Auswahl läge unter den folgenden Karten und Gruppenköpfen */}
      <div
        className={`pointer-events-none relative mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 empty:hidden ${ENTRY_INDENT}`}
      >
        {dossiers}
        {footerEnd && <div className="ml-auto">{footerEnd}</div>}
      </div>
    </article>
  )
}
