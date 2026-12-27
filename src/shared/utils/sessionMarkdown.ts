/**
 * Issue #246 — eine Sitzung als Markdown-Datei (Inhalt und Dateiname).
 *
 * Der Sitzungstitel steht weder im Inhalt noch im Dateinamen: er kann auch
 * pseudonymisiert Klarnamen enthalten (selbst getippt, Dateiname eines PDFs).
 * Die Zusammenfassung kommt schon in der gewählten Ansicht an, nur das
 * Transkript rendert diese Funktion selbst über den einen Walker
 * (`tiptapToText`): mit Sprechern, ohne Zeitmarken. Stammdaten von
 * Patientendossiers sind nie pseudonymisiert — in der pseudonymisierten
 * Ansicht gehen deshalb nur Diagnosen und Medikation in die Datei.
 */
import type { SessionType } from '../types'
import type { Dossier } from '../types/Dossier'
import type { SpeakerNames } from '../types/Speakers'
import type { ViewMode } from '../types/ViewMode'
import { formatSwissDate, localTodayIso } from './calendar-date'
import { tiptapToText } from './tiptapToText'

export type MarkdownDossier = Pick<
  Dossier,
  'firstName' | 'lastName' | 'publicId' | 'birthDate' | 'diagnoses' | 'medication' | 'note'
>

export interface SessionMarkdownInput {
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
  /** Namen der zugeordneten Sprecher (#257). */
  speakerNames?: SpeakerNames
  /** Hinweis aus `speakerScopeNote` für dieselben `dossiers` in derselben Reihenfolge. */
  speakerScopeNote?: string | null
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
        field('Dossier-ID', dossier.publicId),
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
export function transcriptBody(
  transcript: unknown,
  viewMode: ViewMode,
  speakerNames?: SpeakerNames
): string {
  const paragraphs = tiptapToText(transcript, {
    includeSpeakers: true,
    includeTimestamps: false,
    compact: true,
    chips: viewMode === 'plain' ? 'original' : 'token',
    speakerNames
  })
  return paragraphs.split('\n').join('\n\n')
}

export function buildSessionMarkdown(input: SessionMarkdownInput): string {
  const plain = input.viewMode === 'plain'
  const sections = [
    `# ${entryDateLabel(input.sessionType, input.day)}`,
    `Ansicht: ${viewModeLabel(input.viewMode)}`
  ]

  input.dossiers.forEach((dossier, index) => {
    const heading = dossierHeading(dossier, index, input.dossiers.length, plain)
    sections.push(`${heading}\n\n${masterDataBody(dossier, plain)}`)
  })

  const summary = input.summary?.trim()
  if (summary) sections.push(`## Zusammenfassung\n\n${summary}`)

  sections.push('## Transkript')
  const transcript = transcriptBody(input.transcript, input.viewMode, input.speakerNames)
  if (transcript) {
    if (input.speakerScopeNote) sections.push(input.speakerScopeNote)
    sections.push(transcript)
  }

  return `${sections.join('\n\n')}\n`
}

/**
 * Dateiname aus Art und Zeitpunkt, z. B. «Sitzung 22.12.2026 14.30.md» — in
 * beiden Ansichten nie aus dem Titel: der kann Klarnamen enthalten, und ein
 * Dateiname ist auch ohne Öffnen der Datei sichtbar. Ein PDF mit Dokumentdatum
 * trägt nur dieses (die Importzeit gehörte zu einem anderen Tag). Uhrzeit mit
 * Punkt: «:» ist auf macOS ein Pfadtrenner.
 */
export function sessionMarkdownFileName(session: {
  sessionType: SessionType
  createdAt: string
  documentDate: string | null
}): string {
  if (session.sessionType === 'pdf' && session.documentDate) {
    return `Dokument ${formatSwissDate(session.documentDate)}.md`
  }
  const kind = session.sessionType === 'pdf' ? 'Dokument' : 'Sitzung'
  return timedFileName(kind, session.createdAt)
}

function timedFileName(kind: string, createdAt: string): string {
  const at = new Date(createdAt)
  const pad = (value: number): string => String(value).padStart(2, '0')
  const time = `${pad(at.getHours())}.${pad(at.getMinutes())}`
  return `${kind} ${formatSwissDate(localTodayIso(at))} ${time}.md`
}

export interface NoteMarkdownInput {
  createdAt: string
  viewMode: ViewMode
  /** Seit dem letzten Lauf unverändert und mit Platzhaltern. */
  pseudonymized: boolean
  /** Text der Notiz in der gewählten Ansicht. */
  text: string
  dossiers: MarkdownDossier[]
}

/**
 * Eine Notiz als Markdown-Datei, mit denselben Stammdaten wie eine Sitzung.
 * «pseudonymisiert» steht nur dort, wo es stimmt.
 */
export function buildNoteMarkdown(input: NoteMarkdownInput): string {
  const plain = input.viewMode === 'plain'
  const sections = [`# Notiz vom ${formatSwissDate(localTodayIso(new Date(input.createdAt)))}`]
  if (plain || input.pseudonymized) sections.push(`Ansicht: ${viewModeLabel(input.viewMode)}`)
  input.dossiers.forEach((dossier, index) => {
    const heading = dossierHeading(dossier, index, input.dossiers.length, plain)
    sections.push(`${heading}\n\n${masterDataBody(dossier, plain)}`)
  })
  sections.push('## Notiz')
  const text = input.text.trim()
  if (text) sections.push(text)
  return `${sections.join('\n\n')}\n`
}

/** «Notiz TT.MM.JJJJ HH.MM.md» — nie aus dem Text. */
export function noteMarkdownFileName(createdAt: string): string {
  return timedFileName('Notiz', createdAt)
}
