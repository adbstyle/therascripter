/**
 * Lesbarer Text eines Fehlers für Log und Fehlergrund — nie leer.
 *
 * Node probiert bei einem Host mit IPv4- und IPv6-Adressen jede Adresse
 * (`autoSelectFamily`) und meldet das Scheitern aller als `AggregateError`
 * mit LEERER `message`; die Gründe stecken in `errors`. Ohne Internet (oder
 * mit gesperrtem Netz) endete ein Download deshalb als «gescheitert: » ohne
 * jeden Hinweis, und der Ersteinrichtungs-Bildschirm zeigte eine leere
 * Fehlermeldung.
 */
export function errorText(err: unknown): string {
  if (!(err instanceof Error)) {
    const text = String(err)
    return text.length > 0 ? text : 'Unbekannter Fehler'
  }
  if (err.message.length > 0) return err.message
  const inner = (err as { errors?: unknown }).errors
  if (Array.isArray(inner) && inner.length > 0) {
    const first = errorText(inner[0])
    return inner.length > 1 ? `${first} (und ${inner.length - 1} weitere)` : first
  }
  const code = (err as { code?: unknown }).code
  if (typeof code === 'string' && code.length > 0) return code
  return err.name.length > 0 ? err.name : 'Unbekannter Fehler'
}
