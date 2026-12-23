/**
 * Issue #247 — ein Patientendossier als Markdown-Datei (Inhalt und Dateiname):
 * Stammdaten und alle Einträge mit fertigem Transkript, in der Reihenfolge der
 * Übergabe. Bausteine und Regeln der Ansicht wie bei der Sitzung (#246,
 * `sessionMarkdown.ts`). In der pseudonymisierten Ansicht steht der Name aus
 * den Stammdaten nicht im Inhalt, im Dateinamen steht er nie.
 */
import type { SessionType } from '../types'
import type { SpeakerNames } from '../types/Speakers'
import type { ViewMode } from '../types/ViewMode'
import {
  displayTitle,
  entryDateLabel,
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
  /** Namen der zugeordneten Sprecher aus Sicht dieses Dossiers (#257). */
  speakerNames?: SpeakerNames
}

export interface DossierMarkdownInput {
  dossier: MarkdownDossier
  viewMode: ViewMode
  entries: DossierMarkdownEntry[]
}

const DOSSIER = 'Patientendossier'

/**
 * Jede Sitzung zählt ihre Platzhalter und Sprecher selbst: [PERSON 1] und «Person A»
 * sind nicht überall dieselbe Person. Eine Rolle mit Nummer gehört dagegen zu einer
 * Person des Dossiers.
 */
export const PLACEHOLDER_SCOPE_NOTE =
  'Platzhalter wie [PERSON 1] und Sprecher wie «Person A» gelten nur innerhalb ihres Eintrags. ' +
  'Sprecher mit Rolle und Nummer wie «Klient:in 1» sind in der ganzen Datei dieselbe Person. ' +
  'Ausgenommen ist Text, der aus einer anderen Sitzung eingefügt wurde.'

function entrySection(entry: DossierMarkdownEntry, viewMode: ViewMode): string {
  const parts = [`## ${displayTitle(entry.title)}`, entryDateLabel(entry.sessionType, entry.day)]
  const summary = entry.summary?.trim()
  if (summary) parts.push(`### Zusammenfassung\n\n${summary}`)
  const transcript = transcriptBody(entry.transcript, viewMode, entry.speakerNames)
  parts.push(`### Transkript\n\n${transcript}`.trimEnd())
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

/** In beiden Ansichten ohne Namen: ein Dateiname ist auch ohne Öffnen der Datei sichtbar. */
export const DOSSIER_MARKDOWN_FILE_NAME = `${DOSSIER}.md`
