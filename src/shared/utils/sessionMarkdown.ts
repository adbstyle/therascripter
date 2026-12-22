/**
 * Issue #246 — eine Sitzung als Markdown-Datei (Inhalt und Dateiname).
 *
 * Alle Texte kommen schon in der gewählten Ansicht an (Titel, Zusammenfassung),
 * nur das Transkript rendert diese Funktion selbst über den einen Walker
 * (`tiptapToText`): mit Sprechern, ohne Zeitmarken. Stammdaten von
 * Patientendossiers sind nie pseudonymisiert — in der pseudonymisierten
 * Ansicht gehen deshalb nur Diagnosen und Medikation in die Datei.
 */
import type { SessionType } from '../types'
import type { Dossier } from '../types/Dossier'
import type { ViewMode } from '../types/ViewMode'
import { formatSwissDate } from './calendar-date'
import { tiptapToText } from './tiptapToText'

export type MarkdownDossier = Pick<
  Dossier,
  'firstName' | 'lastName' | 'externalId' | 'birthDate' | 'diagnoses' | 'medication' | 'note'
>

export interface SessionMarkdownInput {
  /** Titel in der gewählten Ansicht; leer → «Transkription ohne Titel». */
  title: string
  sessionType: SessionType
  /** Lokaler Tag der Sitzung bzw. das Dokumentdatum eines PDFs (`YYYY-MM-DD`). */
  day: string
  viewMode: ViewMode
  /** Zusammenfassung in der gewählten Ansicht; null/leer → kein Abschnitt. */
  summary: string | null
  /** TipTap-Dokument des Transkripts (wie `editor.getJSON()`). */
  transcript: unknown
  /** Alle Patientendossiers, denen die Sitzung zugeordnet ist. */
  dossiers: MarkdownDossier[]
}

export const UNTITLED_SESSION = 'Transkription ohne Titel'

/** Längster Dateiname ohne Endung in UTF-8-Bytes — APFS erlaubt 255 pro Name. */
const MAX_FILE_STEM_BYTES = 200

export function displayTitle(title: string): string {
  const trimmed = title.trim()
  return trimmed.length > 0 ? trimmed : UNTITLED_SESSION
}

function field(label: string, value: string | null): string | null {
  const text = value?.trim()
  return text ? `**${label}:**\n${text}` : null
}

function dossierHeading(dossier: MarkdownDossier, index: number, count: number, plain: boolean) {
  if (plain) return `## Patientendossier: ${dossier.firstName} ${dossier.lastName}`
  return count > 1 ? `## Patientendossier ${index + 1}` : '## Patientendossier'
}

/** Stammdaten als Absätze; in der pseudonymisierten Ansicht nur Diagnosen und Medikation. */
export function masterDataBody(dossier: MarkdownDossier, plain: boolean): string {
  const fields = plain
    ? [
        field('Patientendossier-ID', dossier.externalId),
        field('Geburtsdatum', dossier.birthDate ? formatSwissDate(dossier.birthDate) : null),
        field('Diagnosen', dossier.diagnoses),
        field('Medikation', dossier.medication),
        field('Notiz', dossier.note)
      ]
    : [field('Diagnosen', dossier.diagnoses), field('Medikation', dossier.medication)]
  const filled = fields.filter((f): f is string => f !== null)
  if (filled.length > 0) return filled.join('\n\n')
  return plain ? 'Keine weiteren Angaben erfasst.' : 'Keine Diagnosen oder Medikation erfasst.'
}

export function viewModeLabel(viewMode: ViewMode): string {
  return viewMode === 'plain' ? 'Klartext' : 'pseudonymisiert'
}

/** «Sitzung vom TT.MM.JJJJ» bzw. «Dokument vom TT.MM.JJJJ». */
export function entryDateLabel(sessionType: SessionType, day: string): string {
  return `${sessionType === 'pdf' ? 'Dokument' : 'Sitzung'} vom ${formatSwissDate(day)}`
}

/** Transkript als Markdown-Absätze: mit Sprechern, ohne Zeitmarken. */
export function transcriptBody(transcript: unknown, viewMode: ViewMode): string {
  const paragraphs = tiptapToText(transcript, {
    includeSpeakers: true,
    includeTimestamps: false,
    compact: true,
    chips: viewMode === 'plain' ? 'original' : 'token'
  })
  return paragraphs.split('\n').join('\n\n')
}

export function buildSessionMarkdown(input: SessionMarkdownInput): string {
  const plain = input.viewMode === 'plain'
  const sections = [
    `# ${displayTitle(input.title)}`,
    `${entryDateLabel(input.sessionType, input.day)} · Ansicht: ${viewModeLabel(input.viewMode)}`
  ]

  input.dossiers.forEach((dossier, index) => {
    const heading = dossierHeading(dossier, index, input.dossiers.length, plain)
    sections.push(`${heading}\n\n${masterDataBody(dossier, plain)}`)
  })

  const summary = input.summary?.trim()
  if (summary) sections.push(`## Zusammenfassung\n\n${summary}`)

  sections.push(`## Transkript\n\n${transcriptBody(input.transcript, input.viewMode)}`.trimEnd())

  return `${sections.join('\n\n')}\n`
}

/**
 * Dateiname aus dem angezeigten Titel. Entfernt, was macOS oder Finder im
 * Namen nicht verträgt («/» und «:» sind Pfadtrenner, Steuerzeichen), und
 * einen führenden Punkt, der die Datei verstecken würde.
 */
export function sessionMarkdownFileName(title: string): string {
  return markdownFileName(title, UNTITLED_SESSION)
}

/** Wie `sessionMarkdownFileName`, mit eigenem Namen für den leeren Fall. */
export function markdownFileName(name: string, fallback: string): string {
  const stem = name
    .replace(/[/:\\]/g, '-')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '')
    .trim()
  const encoder = new TextEncoder()
  let cut = ''
  let bytes = 0
  for (const char of stem) {
    bytes += encoder.encode(char).length
    if (bytes > MAX_FILE_STEM_BYTES) break
    cut += char
  }
  cut = cut.trim()
  return `${cut.length > 0 ? cut : fallback}.md`
}
