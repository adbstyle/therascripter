import { createHash } from 'crypto'
import type Database from 'better-sqlite3'
import type { BlocklistEntry } from '../../shared/types/NerTypes'
import { PRESET_ROLES } from '../../shared/utils/speakerRoles'
import { createRedactor, type Redactor } from './aiRedaction'
import { readEntrySource, type EntrySourceRow } from './entrySource'

/**
 * Schwärzung einer Notiz (#265 AK 12): alles, was in der Notiz selbst, in einem Eintrag ihrer
 * Patientendossiers oder einer gemerkten Quelle ersetzt ist, dazu die
 * Sperrliste, Name und Geburtsdatum aus den Stammdaten und selbst benannte
 * Personen dieser Dossiers und jener, von denen sie gelöst wurde. Die Einträge zählen unabhängig von den Rechten der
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

const SHORT_MONTHS = [
  ['Jan'],
  ['Feb'],
  ['Mär', 'Mrz'],
  ['Apr'],
  [],
  ['Jun'],
  ['Jul'],
  ['Aug'],
  ['Sep', 'Sept'],
  ['Okt'],
  ['Nov'],
  ['Dez']
]

/**
 * Die üblichen Schreibweisen eines Kalendertags `YYYY-MM-DD`. Die Formen mit
 * Leerzeichen treffen auch Bindestriche (`05-02-1980`), siehe `keyOf`.
 */
export function dateSpellings(iso: string): string[] {
  const [year, month, day] = iso.split('-')
  const m = String(Number(month))
  const d = String(Number(day))
  const index = Number(month) - 1
  const names = [
    MONTHS[index],
    ...(SHORT_MONTHS[index] ?? []).flatMap((short) => [short, `${short}.`])
  ]
  const spellings = [iso]
  for (const dd of new Set([d, day])) {
    for (const mm of new Set([m, month])) {
      for (const yy of [year, year.slice(2)]) {
        spellings.push(`${dd} ${mm} ${yy}`, `${dd}/${mm}/${yy}`)
        for (const first of ['.', '. ']) {
          for (const second of ['.', '. ']) spellings.push(`${dd}${first}${mm}${second}${yy}`)
        }
      }
    }
    for (const name of names) {
      spellings.push(`${dd}. ${name} ${year}`, `${dd}.${name} ${year}`, `${dd} ${name} ${year}`)
    }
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

interface MasterData {
  firstName: string
  lastName: string
  birthDate: string | null
}

/** Name und Geburtsdatum aus den Stammdaten als zu verdeckende Angaben. */
function masterDataTerms(dossiers: MasterData[]): { original: string; type: string }[] {
  return [
    ...dossiers.flatMap(({ firstName, lastName }) =>
      [firstName, lastName, `${firstName} ${lastName}`].map((original) => ({
        original,
        type: 'PERSON'
      }))
    ),
    ...dossiers.flatMap(({ birthDate }) =>
      birthDate ? dateSpellings(birthDate).map((original) => ({ original, type: 'DATUM' })) : []
    )
  ]
}

/** Dasselbe für alle Patientendossiers eines Eintrags, auch nicht freigegebene. */
export function entryMasterDataTerms(
  db: Database.Database,
  sessionId: string
): { original: string; type: string }[] {
  return masterDataTerms(
    db
      .prepare(
        `SELECT d.first_name AS firstName, d.last_name AS lastName, d.birth_date AS birthDate
         FROM dossiers d JOIN session_dossiers sd ON sd.dossier_id = d.id
         WHERE sd.session_id = ?`
      )
      .all(sessionId) as MasterData[]
  )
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

  // Die eigenen Platzhalter: ihr Wortlaut ist auch dort verdeckt, wo er als Text steht
  const note = db
    .prepare('SELECT doc, entity_map AS entityMap FROM notes WHERE id = ?')
    .get(noteId) as { doc: string | null; entityMap: string | null } | undefined
  if (note?.doc) {
    sources.push({
      document: JSON.parse(note.doc),
      entityMap: note.entityMap ? JSON.parse(note.entityMap) : {},
      snapshots: []
    })
  }

  // Gelöste Dossiers schwärzen weiter, solange es sie gibt
  const own = `SELECT dossier_id FROM note_dossiers WHERE note_id = @noteId
    UNION SELECT dossier_id FROM note_former_dossiers WHERE note_id = @noteId`
  const dossiers = db
    .prepare(
      `SELECT id, first_name AS firstName, last_name AS lastName, birth_date AS birthDate
       FROM dossiers WHERE id IN (${own})`
    )
    .all({ noteId }) as {
    id: string
    firstName: string
    lastName: string
    birthDate: string | null
  }[]
  const roles = db
    .prepare(`SELECT DISTINCT role FROM dossier_people WHERE dossier_id IN (${own})`)
    .pluck()
    .all({ noteId }) as string[]

  const known = [
    ...masterDataTerms(dossiers),
    // Selbst benannte Rollen sind freie Eingaben und können Namen sein
    ...roles
      .filter((role) => !PRESET_ROLES.includes(role))
      .map((original) => ({ original, type: 'PERSON' }))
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
