import { formatSwissDate, localTodayIso } from '../../../shared/utils/calendar-date'
import { normalizeDossierKey } from '../../../shared/utils/dossier-normalize'
import type { DossierRef } from '../../../shared/types/Dossier'

/** «Nachname, Vorname» — Übersicht, Hinweise, Plaketten. */
export function dossierListName(ref: Pick<DossierRef, 'firstName' | 'lastName'>): string {
  return `${ref.lastName}, ${ref.firstName}`
}

/** «Vorname Nachname» — Seitenkopf und Dialogtitel. */
export function dossierDisplayName(ref: Pick<DossierRef, 'firstName' | 'lastName'>): string {
  return `${ref.firstName} ${ref.lastName}`
}

/** «03.02.1978 · K7QF-2M9X» zur Unterscheidung gleichnamiger Dossiers. */
export function dossierIdentification(ref: Pick<DossierRef, 'publicId' | 'birthDate'>): string {
  return [ref.birthDate ? formatSwissDate(ref.birthDate) : null, ref.publicId]
    .filter(Boolean)
    .join(' · ')
}

type NameFields = Pick<DossierRef, 'firstName' | 'lastName'>
type DistinctionFields = NameFields & Pick<DossierRef, 'publicId' | 'birthDate'>

/**
 * Mehrfach vergebene Namen (Schlüssel wie `dossierNameKey`) und darunter die
 * Geburtsdaten, die mehrere gleichnamige Dossiers teilen. Ein `Set` der Namen,
 * damit jede Stelle es als `ReadonlySet<string>` weiterreichen kann.
 */
export class AmbiguousDossierNames extends Set<string> {
  readonly sharedBirthDates: ReadonlySet<string>
  constructor(keys: Iterable<string> = [], sharedBirthDates: ReadonlySet<string> = new Set()) {
    super(keys)
    this.sharedBirthDates = sharedBirthDates
  }
}

function birthDateKey(ref: NameFields & Pick<DossierRef, 'birthDate'>): string {
  return `${dossierNameKey(ref)}\u0000${ref.birthDate}`
}

/** Vergleichsschlüssel des angezeigten Namens (gleiche Regel wie die Dublettenprüfung). */
export function dossierNameKey(ref: NameFields): string {
  return `${normalizeDossierKey(ref.lastName)}\u0000${normalizeDossierKey(ref.firstName)}`
}

/** Namen (Schlüssel), die mehr als ein Dossier trägt. */
export function ambiguousDossierNames(
  list: readonly (NameFields & Pick<DossierRef, 'birthDate'>)[]
): AmbiguousDossierNames {
  const seen = new Set<string>()
  const keys = new Set<string>()
  const seenBirthDates = new Set<string>()
  const sharedBirthDates = new Set<string>()
  for (const ref of list) {
    const key = dossierNameKey(ref)
    if (seen.has(key)) keys.add(key)
    else seen.add(key)
    if (!ref.birthDate) continue
    const birth = birthDateKey(ref)
    if (seenBirthDates.has(birth)) sharedBirthDates.add(birth)
    else seenBirthDates.add(birth)
  }
  return new AmbiguousDossierNames(keys, sharedBirthDates)
}

/**
 * Zusatz für gleichnamige Dossiers (Sichtprüfung): gibt es mehrere Dossiers
 * mit diesem Namen, das Geburtsdatum, sonst die Dossier-ID (teilen sie auch
 * das Geburtsdatum, beides); bei eindeutigem Namen kein Zusatz ('').
 */
export function dossierDistinction(ref: DistinctionFields, ambiguous: ReadonlySet<string>): string {
  if (!ambiguous.has(dossierNameKey(ref))) return ''
  const shared =
    ambiguous instanceof AmbiguousDossierNames && ambiguous.sharedBirthDates.has(birthDateKey(ref))
  if (ref.birthDate && !shared) return formatSwissDate(ref.birthDate)
  return dossierIdentification(ref)
}

/** «Hofer, Lukas» bzw. bei gleichnamigen Dossiers «Hofer, Lukas (03.02.1978)». */
export function dossierLabel(ref: DistinctionFields, ambiguous: ReadonlySet<string>): string {
  const distinction = dossierDistinction(ref, ambiguous)
  return distinction ? `${dossierListName(ref)} (${distinction})` : dossierListName(ref)
}

export function pluralize(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

/** «Keine Einträge», «1 Eintrag», «9 Einträge». */
export function entryCountLabel(count: number): string {
  return count === 0 ? 'Keine Einträge' : pluralize(count, 'Eintrag', 'Einträge')
}

function shiftIsoDay(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  return localTodayIso(new Date(y, m - 1, d + days))
}

/**
 * Tag des jüngsten Eintrags: «Heute», «Gestern», «05.11.» im laufenden Jahr,
 * sonst «05.11.2025»; ohne Einträge «—». `day` und `todayIso` sind lokale
 * ISO-Tage (der Main-Prozess rechnet `lastEntryDay` schon in Lokalzeit).
 */
export function lastEntryLabel(day: string | null, todayIso: string = localTodayIso()): string {
  if (!day) return '—'
  if (day === todayIso) return 'Heute'
  if (day === shiftIsoDay(todayIso, -1)) return 'Gestern'
  const swiss = formatSwissDate(day)
  return day.slice(0, 4) === todayIso.slice(0, 4) ? swiss.slice(0, 6) : swiss
}

/**
 * «Es gibt bereits ein Patientendossier mit diesem Namen (11.06.1969 · K7QF-2M9X).»
 * Die Klammer unterscheidet gleichnamige Dossiers über Geburtsdatum und
 * Dossier-ID.
 */
export function duplicateNameText(duplicates: DossierRef[]): string {
  const what =
    duplicates.length === 1 ? 'ein Patientendossier' : `${duplicates.length} Patientendossiers`
  const ids = duplicates.map(dossierIdentification).filter(Boolean)
  return `Es gibt bereits ${what} mit diesem Namen${ids.length > 0 ? ` (${ids.join('; ')})` : ''}.`
}

/**
 * Vollständiger Zusatz für gleichnamige Dossiers in Dialogen: «Geburtsdatum ·
 * Dossier-ID»; bei eindeutigem Namen ''.
 */
export function dossierFullDistinction(
  ref: DistinctionFields,
  ambiguous: ReadonlySet<string>
): string {
  return ambiguous.has(dossierNameKey(ref)) ? dossierIdentification(ref) : ''
}
