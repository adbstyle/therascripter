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

function displayTitle(title: string): string {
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

function dossierSection(dossier: MarkdownDossier, index: number, count: number, plain: boolean) {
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
  const body =
    filled.length > 0
      ? filled.join('\n\n')
      : plain
        ? 'Keine weiteren Angaben erfasst.'
        : 'Keine Diagnosen oder Medikation erfasst.'
  return `${dossierHeading(dossier, index, count, plain)}\n\n${body}`
}

export function buildSessionMarkdown(input: SessionMarkdownInput): string {
  const plain = input.viewMode === 'plain'
  const kind = input.sessionType === 'pdf' ? 'Dokument' : 'Sitzung'
  const sections = [
    `# ${displayTitle(input.title)}`,
    `${kind} vom ${formatSwissDate(input.day)} · Ansicht: ${plain ? 'Klartext' : 'pseudonymisiert'}`
  ]

  input.dossiers.forEach((dossier, index) => {
    sections.push(dossierSection(dossier, index, input.dossiers.length, plain))
  })

  const summary = input.summary?.trim()
  if (summary) sections.push(`## Zusammenfassung\n\n${summary}`)

  const paragraphs = tiptapToText(input.transcript, {
    includeSpeakers: true,
    includeTimestamps: false,
    compact: true,
    chips: plain ? 'original' : 'token'
  })
  sections.push(`## Transkript\n\n${paragraphs.split('\n').join('\n\n')}`.trimEnd())

  return `${sections.join('\n\n')}\n`
}

/**
 * Dateiname aus dem angezeigten Titel. Entfernt, was macOS oder Finder im
 * Namen nicht verträgt («/» und «:» sind Pfadtrenner, Steuerzeichen), und
 * einen führenden Punkt, der die Datei verstecken würde.
 */
export function sessionMarkdownFileName(title: string): string {
  const stem = displayTitle(title)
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
  return `${cut.length > 0 ? cut : UNTITLED_SESSION}.md`
}
