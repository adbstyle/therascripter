import { formatSwissDate } from '../../shared/utils/calendar-date'
import { entryDateLabel } from '../../shared/utils/sessionMarkdown'
import type { AiEntryPage, AiEntryView, AiReadableEntry } from './AiReadService'

/** Antworttexte der lesenden Werkzeuge (#261). Rein; alles ist bereits geschwärzt. */

/** Unter den Grenzen der Clients (Claude Code 25'000 Tokens pro Ergebnis). */
export const ENTRY_PAGE_CHARS = 40_000
export const ENTRIES_PER_PAGE = 15

export const AI_PLACEHOLDER_NOTE =
  'Hinweis: Platzhalter wie [PERSON 1] und Sprecher wie «Person A» gelten nur innerhalb ihres Eintrags; in einem anderen Eintrag können sie andere Personen bezeichnen. Ein Platzhalter ohne Nummer wie [PERSON] ist keiner bestimmten Person zugeordnet. Eine Rolle mit Nummer wie «Klient:in 1» ist innerhalb eines Patientendossiers immer dieselbe Person.'

const UNREADABLE = 'Therascript kann diesen Eintrag nicht lesen.'
const IMPORT_DAY = ' (Tag des Imports, kein Dokumentdatum erfasst)'
/** So weit zurück gilt eine offene Klammer als angefangener Platzhalter. */
const MAX_BRACKET = 80

/** Aneinandergehängt ergeben die Seiten genau `text`. */
export function paginate(text: string, max: number): string[] {
  const pages: string[] = []
  let rest = text
  while (rest.length > max) {
    const head = rest.slice(0, max)
    let cut = head.lastIndexOf('\n') + 1
    if (cut === 0) cut = head.search(/\s\S*$/) + 1
    if (cut === 0) cut = /[\uD800-\uDBFF]$/.test(head) ? max - 1 : max
    const open = head.lastIndexOf('[', cut - 1)
    if (open > 0 && cut - open <= MAX_BRACKET && !head.slice(open, cut).includes(']')) cut = open
    pages.push(rest.slice(0, cut))
    rest = rest.slice(cut)
  }
  pages.push(rest)
  return pages
}

function pageLine(tool: string, page: number, pages: number): string[] {
  if (pages <= 1) return []
  const next = page < pages ? ` Weiter mit ${tool} und seite ${page + 1}.` : ''
  return [`Seite ${page} von ${pages}.${next}`]
}

export function formatMasterData(
  publicId: string,
  data: { diagnoses: string; medication: string }
): string {
  return [
    `Patientendossier ${publicId}`,
    `Diagnosen:\n${data.diagnoses || 'Keine Diagnosen erfasst.'}`,
    `Medikation:\n${data.medication || 'Keine Medikation erfasst.'}`
  ].join('\n\n')
}

function listEntry(view: AiEntryView): string {
  const label = `${entryDateLabel(view.type, view.day)}${view.dayIsImport ? IMPORT_DAY : ''}`
  const id = `Eintrags-ID: ${view.id}`
  if (!view.readable) return [label, id, UNREADABLE].join('\n')
  const summary = view.summary === null ? [] : [`Zusammenfassung: ${view.summary}`]
  return [label, `Titel: ${view.title}`, id, ...summary].join('\n')
}

export function formatEntryList(publicId: string, page: number, result: AiEntryPage): string {
  const count = result.total === 1 ? '1 Eintrag' : `${result.total} Einträge`
  const head = [
    `Patientendossier ${publicId}: ${count} mit fertigem Transkript, älteste zuerst.`,
    AI_PLACEHOLDER_NOTE,
    ...pageLine('eintraege_auflisten', page, result.pages)
  ].join('\n')
  return [head, ...result.items.map(listEntry)].join('\n\n')
}

function speakerLines(dossiers: AiReadableEntry['dossiers']): string[] {
  if (!dossiers.some((dossier) => dossier.speakers.length > 0)) {
    return [`Patientendossiers: ${dossiers.map((dossier) => dossier.publicId).join(', ')}`]
  }
  return [
    'Patientendossiers und Sprecher:',
    ...dossiers.map(
      (dossier) =>
        `- ${dossier.publicId}: ${dossier.speakers
          .map(({ label, role }) => `${label} = ${role ?? 'nicht zugeordnet'}`)
          .join(', ')}`
    )
  ]
}

/** Die Seitengrenze gilt für Zusammenfassung und Transkript, der Kopf steht auf jeder Seite. */
export function formatEntry(view: AiReadableEntry, page: number): string | { lastPage: number } {
  const summary = view.summary === null ? '' : `Zusammenfassung:\n${view.summary}\n\n`
  const pages = paginate(
    `${summary}Transkript:\n${view.transcript || 'Kein Text vorhanden.'}`,
    ENTRY_PAGE_CHARS
  )
  if (page > pages.length) return { lastPage: pages.length }
  const head = [
    `Eintrag ${view.id}`,
    `Datum: ${formatSwissDate(view.day)}${view.dayIsImport ? IMPORT_DAY : ''}`,
    `Art: ${view.type === 'pdf' ? 'Dokument' : 'Sitzung'}`,
    `Titel: ${view.title}`,
    ...speakerLines(view.dossiers),
    AI_PLACEHOLDER_NOTE,
    ...pageLine('eintrag_lesen', page, pages.length)
  ].join('\n')
  return `${head}\n\n${pages[page - 1]}`
}
