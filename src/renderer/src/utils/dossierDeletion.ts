import { dossierFullDistinction, dossierListName, pluralize } from './dossierFormat'
import type { Dossier, DossierDeletePreview, DossierRef } from '../../../shared/types/Dossier'

/** Höchstens so viele andere Dossiers werden mit Namen genannt. */
const MAX_NAMED_DOSSIERS = 3

/**
 * Name eines anderen Dossiers; gleichnamige mit «Geburtsdatum · Dossier-ID» in
 * Klammern (wie im Löschdialog einer Sitzung).
 */
function otherName(ref: DossierRef, ambiguous: ReadonlySet<string>): string {
  const distinction = dossierFullDistinction(ref, ambiguous)
  return distinction ? `${dossierListName(ref)} (${distinction})` : dossierListName(ref)
}

/** «2 Sitzungen», «6 Sitzungen und 2 PDF-Dokumente», «1 Sitzung, 1 PDF-Dokument und 2 Notizen». */
function describeContents({
  sessions,
  pdfs,
  notes = 0
}: {
  sessions: number
  pdfs: number
  notes?: number
}): string {
  const parts: string[] = []
  if (sessions > 0) parts.push(pluralize(sessions, 'Sitzung', 'Sitzungen'))
  if (pdfs > 0) parts.push(pluralize(pdfs, 'PDF-Dokument', 'PDF-Dokumente'))
  if (notes > 0) parts.push(pluralize(notes, 'Notiz', 'Notizen'))
  const last = parts.pop() ?? ''
  return parts.length > 0 ? `${parts.join(', ')} und ${last}` : last
}

/**
 * «im Dossier Hofer, Maria», «in den Dossiers Hofer, Maria; Keller, Nina und
 * 2 weiteren» — Semikolon, weil die Namen selbst ein Komma tragen.
 */
function describeOtherDossiers(others: DossierRef[], ambiguous: ReadonlySet<string>): string {
  if (others.length === 0) return 'in anderen Dossiers'
  if (others.length === 1) return `im Dossier ${otherName(others[0], ambiguous)}`
  const named = others.slice(0, MAX_NAMED_DOSSIERS).map((ref) => otherName(ref, ambiguous))
  const rest = others.length - named.length
  if (rest > 0) return `in den Dossiers ${named.join('; ')} und ${rest} weiteren`
  return `in den Dossiers ${named.slice(0, -1).join('; ')} und ${named[named.length - 1]}`
}

export interface DeleteDossierSummary {
  title: string
  message: string
  sections: { heading: string; items: string[] }[]
  confirmLabel: string
}

/**
 * Relativsatz zu den geteilten Inhalten mit passendem Genus und Numerus:
 * «1 Sitzung, die … liegt», «1 PDF-Dokument, das … liegt», sonst (mehrere
 * oder gemischt) «…, die … liegen».
 */
function sharedClause(
  shared: DossierDeletePreview['shared'],
  ambiguous: ReadonlySet<string>
): string {
  const count = shared.sessions + shared.pdfs + shared.notes
  const pronoun = count === 1 && shared.pdfs === 1 ? 'das' : 'die'
  const verb = count === 1 ? 'liegt' : 'liegen'
  return `${describeContents(shared)}, ${pronoun} auch ${describeOtherDossiers(
    shared.otherDossiers,
    ambiguous
  )} ${verb}`
}

/** «2 weitere Personen und die Zuordnung der Sprecher in 3 Sitzungen», leer ohne beides. */
function describePeople({ others, assignedSessions }: DossierDeletePreview['people']): string {
  const persons = others > 0 ? pluralize(others, 'weitere Person', 'weitere Personen') : ''
  if (assignedSessions === 0) return persons
  const assignments = `Zuordnung der Sprecher in ${pluralize(assignedSessions, 'Sitzung', 'Sitzungen')}`
  return persons ? `${persons} und die ${assignments}` : assignments
}

/**
 * Was der Dialog nach aktuellem Stand nennt (#204 AK 17, #207 AK 1): was
 * gelöscht wird und was in anderen Dossiers erhalten bleibt — mit Zahlen.
 * `ambiguous`: mehrfach vergebene Namen (`stores/dossierNames`) — solche
 * Dossiers nennt der Dialog mit «Geburtsdatum · Dossier-ID», das zu löschende
 * (`self`) schon im Titel.
 */
export function summarizeDeletion(
  preview: DossierDeletePreview,
  ambiguous: ReadonlySet<string> = new Set(),
  self?: Dossier | null
): DeleteDossierSummary {
  const { sessions, pdfs, notes } = preview.exclusive
  const exclusiveCount = sessions + pdfs + notes
  const sharedCount = preview.shared.sessions + preview.shared.pdfs + preview.shared.notes
  // Gleichnamige Dossiers schon im Titel unterscheiden (Sichtprüfung)
  const distinction = self ? dossierFullDistinction(self, ambiguous) : ''
  const name = distinction ? `${preview.displayName} (${distinction})` : preview.displayName
  const deleted: string[] = []
  if (sessions + pdfs > 0) {
    deleted.push(`${describeContents({ sessions, pdfs })} samt Text und Zusammenfassung`)
  }
  if (notes > 0) deleted.push(pluralize(notes, 'Notiz', 'Notizen'))
  // Suchdaten nur, soweit es sie gibt (Epic EK 22: keine unzutreffende Aussage)
  // (gleicher Wortlaut wie im Löschdialog einer Sitzung, sessionDeletionDetails)
  if (preview.search.exclusiveSearchable > 0) deleted.push('Für die Suche aufbereitete Texte')
  deleted.push('Stammdaten, Diagnosen, Medikation und Notiz in den Stammdaten')
  const people = describePeople(preview.people)
  if (people) deleted.push(people)
  if (preview.search.recentQueries > 0) {
    deleted.push(
      `${pluralize(
        preview.search.recentQueries,
        'letzte Suchanfrage',
        'letzte Suchanfragen'
      )} mit Namen oder ID dieses Patientendossiers`
    )
  }

  const kept: string[] = []
  if (sharedCount > 0) {
    kept.push(sharedClause(preview.shared, ambiguous))
  }
  if (exclusiveCount > 0 || sharedCount > 0) kept.push('Einträge in der Sperrliste')
  if (preview.literatureCount > 0) kept.push('Verknüpfte Fachliteratur')

  return {
    title: `Patientendossier ${name} löschen?`,
    message:
      exclusiveCount > 0
        ? 'Das Dossier und alle Inhalte, die nur ihm zugeordnet sind, werden endgültig entfernt.'
        : 'Das Patientendossier wird endgültig entfernt.',
    sections: [
      { heading: 'Gelöscht werden:', items: deleted },
      { heading: 'Erhalten bleiben:', items: kept }
    ].filter((section) => section.items.length > 0),
    confirmLabel:
      exclusiveCount > 0
        ? `Dossier und ${pluralize(exclusiveCount, 'Inhalt', 'Inhalte')} löschen`
        : 'Dossier löschen'
  }
}
