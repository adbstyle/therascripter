/** Ohne Namen und Inhalte: bei Fehlern nur Art und Code. */
export function describeError(error: unknown): string {
  const { name, code } = (error ?? {}) as { name?: unknown; code?: unknown }
  return [name, code].filter((part) => typeof part === 'string').join(' ') || 'unbekannt'
}
