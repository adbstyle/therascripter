/**
 * Issue #247 — ein Patientendossier als Markdown-Datei (Inhalt und Dateiname):
 * Stammdaten und alle Einträge mit fertigem Transkript, in der Reihenfolge der
 * Übergabe. Bausteine und Regeln der Ansicht wie bei der Sitzung (#246,
 * `sessionMarkdown.ts`). In der pseudonymisierten Ansicht nennt weder der
 * Inhalt noch der Dateiname den Namen aus den Stammdaten.
 */
import type { SessionType } from '../types'
import type { ViewMode } from '../types/ViewMode'
import {
  displayTitle,
  entryDateLabel,
  markdownFileName,
  masterDataBody,
  transcriptBody,
  viewModeLabel,
  type MarkdownDossier
} from './sessionMarkdown'

export interface DossierMarkdownEntry {
  /** Titel in der gewählten Ansicht; leer → «Transkription ohne Titel». */
  title: string
  sessionType: SessionType
  /** Lokaler Tag der Sitzung bzw. das Dokumentdatum eines PDFs (`YYYY-MM-DD`). */
  day: string
  /** Zusammenfassung in der gewählten Ansicht; null/leer → kein Abschnitt. */
  summary: string | null
  /** TipTap-Dokument des Transkripts. */
  transcript: unknown
}

export interface DossierMarkdownInput {
  dossier: MarkdownDossier
  viewMode: ViewMode
  entries: DossierMarkdownEntry[]
}

const DOSSIER = 'Patientendossier'

/** Jede Sitzung zählt ihre Platzhalter selbst: [PERSON 1] ist nicht überall dieselbe Person. */
export const PLACEHOLDER_SCOPE_NOTE =
  'Platzhalter wie [PERSON 1] gelten nur innerhalb ihres Eintrags.'

function entrySection(entry: DossierMarkdownEntry, viewMode: ViewMode): string {
  const parts = [`## ${displayTitle(entry.title)}`, entryDateLabel(entry.sessionType, entry.day)]
  const summary = entry.summary?.trim()
  if (summary) parts.push(`### Zusammenfassung\n\n${summary}`)
  parts.push(`### Transkript\n\n${transcriptBody(entry.transcript, viewMode)}`.trimEnd())
  return parts.join('\n\n')
}

export function buildDossierMarkdown({ dossier, viewMode, entries }: DossierMarkdownInput): string {
  const plain = viewMode === 'plain'
  const sections = [
    plain ? `# ${DOSSIER}: ${dossier.firstName} ${dossier.lastName}` : `# ${DOSSIER}`,
    `Ansicht: ${viewModeLabel(viewMode)}`,
    PLACEHOLDER_SCOPE_NOTE,
    `## Stammdaten\n\n${masterDataBody(dossier, plain)}`,
    ...entries.map((entry) => entrySection(entry, viewMode))
  ]
  return `${sections.join('\n\n')}\n`
}

/** Klartext «Nachname, Vorname.md», pseudonymisiert neutral «Patientendossier.md». */
export function dossierMarkdownFileName(
  dossier: Pick<MarkdownDossier, 'firstName' | 'lastName'>,
  viewMode: ViewMode
): string {
  const name = viewMode === 'plain' ? `${dossier.lastName}, ${dossier.firstName}` : DOSSIER
  return markdownFileName(name, DOSSIER)
}
