import type Database from 'better-sqlite3'
import { backfillPlainTexts } from './plainTexts'
import { DossierPeopleRepository } from './repositories/DossierPeopleRepository'
import { DossierRepository } from './repositories/DossierRepository'
import { NoteRepository } from './repositories/NoteRepository'

// Datenbank-Wartung ausserhalb der Migrations-Transaktionen (Issue #202).

/** Name des einmaligen Wartungsschritts in app_maintenance (Migration 018). */
export const SECURE_DELETE_VACUUM = 'secure-delete-vacuum'

/** Issue #203 (Migration 019): Klartext von Titel/Zusammenfassung des Bestands berechnen. */
export const PLACEHOLDER_PLAIN_BACKFILL = 'placeholder-plain-backfill'

/**
 * PRAGMA wal_checkpoint(TRUNCATE): schreibt den WAL in die Datenbankdatei und
 * kürzt ihn auf null Bytes. Gibt false zurück, wenn der Checkpoint blockiert
 * war (busy ≠ 0) und deshalb nicht vollständig lief.
 */
export function walCheckpointTruncate(db: Database.Database): boolean {
  const result = db.pragma('wal_checkpoint(TRUNCATE)') as { busy: number }[]
  return (result[0]?.busy ?? 0) === 0
}

/**
 * Nach dem Commit eines Löschens oder Überschreibens: leert den WAL, die
 * Datenbankdatei hat `secure_delete` schon überschrieben. Ein Fehler wird nur
 * geloggt, denn die Änderung selbst gilt; der nächste Checkpoint holt ihn nach.
 */
export function checkpointAfterDelete(db: Database.Database, caller: string): void {
  try {
    if (!walCheckpointTruncate(db)) {
      console.error(
        `[${caller}] WAL-Checkpoint blockiert — wird beim nächsten Löschen bzw. Start nachgeholt`
      )
    }
  } catch (error) {
    console.error(`[${caller}] WAL-Checkpoint fehlgeschlagen:`, error)
  }
}

/**
 * Läuft bei jedem Öffnen der Datenbank, nach den Migrationen.
 *
 * 1. Einmalig nach dem Update auf #202: VACUUM. secure_delete überschreibt nur
 *    künftig freigegebene Inhalte; bei Bestandsnutzer:innen liegen ältere
 *    Fassungen (z. B. entity_map mit Klarnamen, früher gelöschte Sitzungen) noch
 *    in freien Seiten und Freiblöcken. VACUUM baut die Datei neu auf. Es darf
 *    nicht in einer Transaktion laufen und steht deshalb nicht im
 *    Migrations-Runner; Migration 018 legt den Schritt als offen an, erst nach
 *    erfolgreichem VACUUM wird er als erledigt vermerkt — bricht der Start
 *    mittendrin ab, läuft er beim nächsten Start erneut (VACUUM ist atomar).
 * 2. Immer: Dossiers ergänzen, die eine ältere App-Version auf dieser Datenbank
 *    angelegt hat (#257). Migration 022 gilt dann schon als angewendet.
 * 3. Immer: Dossier-IDs vergeben, wo sie fehlen (#260 PC 3) — der Bestand nach
 *    Migration 023 (SQL vergibt keine) und Dossiers einer älteren App-Version.
 * 4. Immer: WAL-Checkpoint. Holt einen blockierten Checkpoint nach dem Löschen
 *    nach und schliesst die Lücke «Absturz zwischen Commit und Checkpoint».
 */
export function runStartupMaintenance(db: Database.Database): void {
  // Kein Schritt ist startkritisch: ein Fehler (z. B. Platte voll
  // beim VACUUM) wird geloggt, der Schritt bleibt offen und läuft beim
  // nächsten Start erneut — die App startet trotzdem.
  // Issue #203 — einmalig: title_plain/summary_plain des Bestands. Läuft vor
  // dem VACUUM; einzelne Zeilen scheitern still (bleiben Platzhalter).
  try {
    const pendingPlain = db
      .prepare('SELECT 1 FROM app_maintenance WHERE task = ? AND done_at IS NULL')
      .get(PLACEHOLDER_PLAIN_BACKFILL)
    if (pendingPlain) {
      const written = backfillPlainTexts(db)
      db.prepare('UPDATE app_maintenance SET done_at = ? WHERE task = ?').run(
        new Date().toISOString(),
        PLACEHOLDER_PLAIN_BACKFILL
      )
      console.log(`[DB] Klartext für ${written} Sitzungen berechnet`)
    }
  } catch (error) {
    console.error(
      '[DB] Klartext-Backfill fehlgeschlagen — wird beim nächsten Start wiederholt:',
      error
    )
  }

  try {
    new DossierPeopleRepository(db).repairDossiers()
  } catch (error) {
    console.error('[DB] Patientendossiers konnten nicht ergänzt werden:', error)
  }

  try {
    new DossierRepository(db).repairPublicIds()
  } catch (error) {
    console.error('[DB] Dossier-IDs konnten nicht vergeben werden:', error)
  }

  try {
    new NoteRepository(db).deleteAllUntouched()
  } catch (error) {
    console.error('[DB] Leere Notizen konnten nicht entfernt werden:', error)
  }

  try {
    const pending = db
      .prepare('SELECT 1 FROM app_maintenance WHERE task = ? AND done_at IS NULL')
      .get(SECURE_DELETE_VACUUM)
    if (pending) {
      db.exec('VACUUM')
      db.prepare('UPDATE app_maintenance SET done_at = ? WHERE task = ?').run(
        new Date().toISOString(),
        SECURE_DELETE_VACUUM
      )
      console.log('[DB] Einmaliges VACUUM nach Aktivierung von secure_delete ausgeführt')
    }
  } catch (error) {
    console.error(
      '[DB] Einmaliges VACUUM fehlgeschlagen — wird beim nächsten Start wiederholt:',
      error
    )
  }

  try {
    if (!walCheckpointTruncate(db)) {
      console.error(
        '[DB] WAL-Checkpoint beim Start blockiert — wird beim nächsten Löschen nachgeholt'
      )
    }
  } catch (error) {
    console.error('[DB] WAL-Checkpoint beim Start fehlgeschlagen:', error)
  }
}
