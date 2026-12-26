import type { AiClientKey } from '../ai/clients'

/**
 * KI-Verbindungen (Epic #238, Story #260). Eine KI-Anwendung hat höchstens
 * eine Verbindung; sie gilt für alle Bereiche der KI-Anwendung.
 */

/** «write» schliesst «read» ein. Kein Recht = kein Eintrag. */
export type AiRight = 'read' | 'write'

export interface AiDossierRight {
  /** Interne ID (`dossiers.id`), nie die Dossier-ID. */
  dossierId: string
  right: AiRight
}

export interface AiConnection {
  id: string
  client: AiClientKey
  name: string
  rights: AiDossierRight[]
  createdAt: string
  updatedAt: string
}

/** Offene Anfrage; lebt nur im Speicher und verfällt mit dem Beenden der App. */
export interface AiConnectionRequest {
  id: string
  client: AiClientKey
  /** Zuletzt angefragt: eine wiederholte Anfrage erneuert den Zeitpunkt. */
  requestedAt: string
  /** Bestehende Verbindung derselben KI-Anwendung; Annehmen führt sie weiter (#260 PC 2). */
  existing: AiConnection | null
  /** Freier Name als Vorschlag, bei bestehender Verbindung ihr Name. */
  suggestedName: string
}

/**
 * absent: KI-Anwendung auf diesem Mac nicht gefunden.
 * other-copy: eingerichtet, aber mit dem Pfad einer anderen Kopie von Therascript.
 * unreadable: Einstellungsdatei der KI-Anwendung ist nicht lesbar oder kein gültiges JSON.
 */
export type AiAppState = 'absent' | 'not-set-up' | 'set-up' | 'other-copy' | 'unreadable'

export interface AiAppStatus {
  client: AiClientKey
  state: AiAppState
}

export interface AiOverview {
  /** false: Therascript liegt nicht im Programme-Ordner, Einrichten gesperrt (#260 AK 14). */
  canSetUp: boolean
  apps: AiAppStatus[]
  /** Alphabetisch nach Name. */
  connections: AiConnection[]
  /** Älteste zuerst, höchstens eine pro KI-Anwendung. */
  requests: AiConnectionRequest[]
}

export type AiSetUpResult =
  | { ok: true }
  | { ok: false; reason: 'not-in-applications' | 'app-absent' | 'unreadable' | 'write-failed' }

/** `has-connection`: erst nach Bestätigung (`confirmed: true`) entfernen (#260 AK 12). */
export type AiRemoveResult =
  | { ok: true }
  | { ok: false; reason: 'has-connection' | 'unreadable' | 'write-failed' }

export type AiRenameResult =
  | { ok: true; connection: AiConnection }
  | { ok: false; reason: 'name-taken' | 'connection-gone' }

export type AiSetRightsResult =
  | { ok: true; connection: AiConnection }
  | { ok: false; reason: 'connection-gone' }

export type AiAcceptResult =
  | { ok: true; connection: AiConnection }
  | { ok: false; reason: 'name-taken' | 'request-gone' }
