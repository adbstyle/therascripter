import { createHash } from 'crypto'
import type Database from 'better-sqlite3'
import type { BlocklistEntry } from '../../shared/types/NerTypes'
import { PRESET_ROLES } from '../../shared/utils/speakerRoles'
import { createRedactor, type Redactor } from './aiRedaction'
import { readEntrySource, type EntrySourceRow } from './entrySource'

/**
 * Schwärzung einer Notiz (#265 AK 12): alles, was in einem Eintrag ihrer
 * Patientendossiers oder einer gemerkten Quelle ersetzt ist, dazu die
 * Sperrliste, Name und Geburtsdatum aus den Stammdaten und selbst benannte
 * Personen dieser Dossiers. Die Einträge zählen unabhängig von den Rechten der
 * Verbindung und werden in keiner Antwort genannt. Immer ohne Nummer, weil
 * derselbe Platzhalter in zwei Einträgen verschiedene Personen meint.
 *
 * Wirft, wenn eine Quelle nicht lesbar ist: dann geht die Notiz nicht hinaus.
 */

const MONTHS = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember'
]

/** Die üblichen Schreibweisen eines Kalendertags `YYYY-MM-DD`. */
export function dateSpellings(iso: string): string[] {
  const [year, month, day] = iso.split('-')
  const m = String(Number(month))
  const d = String(Number(day))
  const name = MONTHS[Number(month) - 1]
  const spellings = [iso]
  for (const dd of new Set([d, day])) {
    for (const mm of new Set([m, month])) {
      for (const yy of [year, year.slice(2)]) {
        spellings.push(`${dd}.${mm}.${yy}`, `${dd}. ${mm}. ${yy}`, `${dd}/${mm}/${yy}`)
      }
    }
    if (name) spellings.push(`${dd}. ${name} ${year}`, `${dd} ${name} ${year}`)
  }
  return spellings
}

/**
 * Stand einer Notiz für `notiz_aendern`: die Revision und ein Kurzwert des
 * geschwärzten Texts. Er veraltet auch, wenn sich ändert, was verdeckt ist
 * (Sperrliste, Einträge). Nur aus dem, was die KI-Anwendung ohnehin liest.
 */
export function noteStand(rev: number, shown: string): string {
  return `${rev}-${createHash('sha256').update(shown).digest('hex').slice(0, 8)}`
}

export function createNoteRedactor(
  db: Database.Database,
  noteId: string,
  blocklist: BlocklistEntry[]
): Redactor {
  const rows = db
    .prepare(
      `SELECT s.anonymized_path AS anonymizedPath, s.entity_map AS entityMapJson,
         s.title_entity_snapshot AS titleSnapshotJson,
         s.summary_entity_snapshot AS summarySnapshotJson
       FROM sessions s
       WHERE s.deleting_at IS NULL AND s.anonymized_path IS NOT NULL AND s.id IN (
         SELECT sd.session_id FROM note_dossiers nd
         JOIN session_dossiers sd ON sd.dossier_id = nd.dossier_id
         WHERE nd.note_id = @noteId
         UNION SELECT session_id FROM note_sources WHERE note_id = @noteId)`
    )
    .all({ noteId }) as EntrySourceRow[]
  const sources = rows.map(readEntrySource)

  const dossiers = db
    .prepare(
      `SELECT d.id, d.first_name AS firstName, d.last_name AS lastName, d.birth_date AS birthDate
       FROM note_dossiers nd JOIN dossiers d ON d.id = nd.dossier_id WHERE nd.note_id = ?`
    )
    .all(noteId) as {
    id: string
    firstName: string
    lastName: string
    birthDate: string | null
  }[]
  const roles = db
    .prepare(
      `SELECT DISTINCT p.role FROM note_dossiers nd
       JOIN dossier_people p ON p.dossier_id = nd.dossier_id WHERE nd.note_id = ?`
    )
    .pluck()
    .all(noteId) as string[]

  const names = [
    ...dossiers.flatMap(({ firstName, lastName }) => [
      firstName,
      lastName,
      `${firstName} ${lastName}`
    ]),
    // Selbst benannte Rollen sind freie Eingaben und können Namen sein
    ...roles.filter((role) => !PRESET_ROLES.includes(role))
  ]
  const known = [
    ...names.map((original) => ({ original, type: 'PERSON' })),
    ...dossiers.flatMap(({ birthDate }) =>
      birthDate ? dateSpellings(birthDate).map((original) => ({ original, type: 'DATUM' })) : []
    )
  ]

  return createRedactor({
    document: { content: sources.map((source) => source.document) },
    // entityIds wie «person-1» wiederholen sich zwischen Einträgen
    entityMap: Object.fromEntries([
      ...sources.flatMap((source, i) =>
        Object.entries(source.entityMap).map(([k, v]) => [`${i}:${k}`, v])
      ),
      ...known.map((value, i) => [`known:${i}`, value])
    ]),
    snapshots: sources.flatMap((source) => source.snapshots),
    blocklist,
    numbered: false
  })
}
