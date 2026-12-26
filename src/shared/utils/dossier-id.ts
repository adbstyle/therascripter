/**
 * Dossier-ID (#260 PC 3): lesbare, feste Kennung wie «K7QF-2M9X». Zufällig,
 * verrät also nichts über den Patienten. Ohne Vokale (keine Wörter) und ohne
 * leicht verwechselbare Zeichen (0/O, 1/I/L).
 */
const ALPHABET = '23456789BCDFGHJKMNPQRSTVWXYZ'
export const DOSSIER_PUBLIC_ID_PATTERN =
  /^[2-9BCDFGHJKMNPQRSTVWXYZ]{4}-[2-9BCDFGHJKMNPQRSTVWXYZ]{4}$/

/** `randomIndex(n)` liefert gleichverteilt 0 … n-1 (im Main-Prozess `crypto.randomInt`). */
export function generateDossierPublicId(randomIndex: (max: number) => number): string {
  let id = ''
  for (let i = 0; i < 8; i++) {
    if (i === 4) id += '-'
    id += ALPHABET[randomIndex(ALPHABET.length)]
  }
  return id
}

/**
 * Suchform ohne Bindestrich und Leerraum, klein. Unter vier Zeichen leer: eine
 * zufällige ID enthielte sonst fast jede kurze Eingabe.
 */
export function dossierPublicIdQuery(query: string): string {
  const compact = query.replace(/[\s-]/g, '').toLowerCase()
  return compact.length >= 4 ? compact : ''
}

export function matchesDossierPublicId(publicId: string, query: string): boolean {
  const wanted = dossierPublicIdQuery(query)
  return wanted !== '' && publicId.replace('-', '').toLowerCase().includes(wanted)
}
