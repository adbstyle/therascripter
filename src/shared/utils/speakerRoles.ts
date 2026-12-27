import type { PlaceholderType } from '../types/EntityMap'
import { cleanDossierText, hasControlChars } from './dossier-normalize'

/** Rolle der Person, der das Dossier gehört. */
export const OWNER_ROLE = 'Klient:in'
export const THERAPIST_ROLE = 'Therapeut:in'
/** Anzeigename des Users selbst; weitere Therapeut:innen zählen ab 2. */
export const SELF_NAME = `${THERAPIST_ROLE} 1`

export const PRESET_ROLES: readonly string[] = [
  OWNER_ROLE,
  THERAPIST_ROLE,
  'Partner:in',
  'Mutter',
  'Vater',
  'Kind',
  'Geschwister',
  'Grossmutter',
  'Grossvater',
  'Angehörige:r',
  'Fachperson'
]

export const MAX_ROLE_LENGTH = 40

export type RoleProblem = 'empty' | 'too-long' | 'invalid-chars' | 'reserved'

/** Ein neuer Platzhaltertyp muss hier stehen, sonst meldet es der Compiler. */
export const PLACEHOLDER_TYPES: Record<PlaceholderType, true> = {
  PERSON: true,
  ORT: true,
  DATUM: true,
  KONTAKT: true,
  ORGANISATION: true,
  MEDIZINISCH: true,
  SONSTIGES: true
}

/** Anzeigeform einer eingegebenen Rolle; Leerzeichen jeder Art und Anzahl zählen als eines. */
export function cleanRole(role: string): string {
  return cleanDossierText(role).replace(/\p{Zs}+/gu, ' ')
}

/**
 * Vergleichsschlüssel für Rollen: Gross-/Kleinschreibung, Leerzeichen am Rand und die Art der
 * Leerzeichen dazwischen unterscheiden nicht. Anders als bei Dossiernamen ohne Umlaut-Regel.
 */
export function normalizeRole(role: string): string {
  return cleanRole(role).toLocaleLowerCase('de-CH')
}

/** Rollen, die wie ein Platzhalter hiessen: «[Person 1]» wäre doppeldeutig. */
const RESERVED_ROLES = new Set(Object.keys(PLACEHOLDER_TYPES).map(normalizeRole))

/**
 * Zeilentrenner, die hasControlChars nicht kennt, und Formatzeichen (z. B.
 * weiches Trennzeichen): mit ihnen sähen zwei verschiedene Rollen gleich aus.
 */
const EXTRA_INVALID_CHARS = /[\u0085\u2028\u2029\p{Cf}]/u

export function roleProblem(role: string): RoleProblem | null {
  const cleaned = cleanRole(role)
  if (cleaned.length === 0) return 'empty'
  if (hasControlChars(cleaned) || EXTRA_INVALID_CHARS.test(cleaned) || /[[\]]/.test(cleaned)) {
    return 'invalid-chars'
  }
  if (cleaned.length > MAX_ROLE_LENGTH) return 'too-long'
  if (RESERVED_ROLES.has(normalizeRole(cleaned))) return 'reserved'
  return null
}
