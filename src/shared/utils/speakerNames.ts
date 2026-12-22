import type { SpeakerNames, SpeakerView } from '../types/Speakers'

export function speakerNamesOf(view: SpeakerView): SpeakerNames {
  return Object.fromEntries(
    Object.entries(view.speakers).map(([key, speaker]) => [key, speaker.name])
  )
}

/**
 * Anzeigename eines Sprechers. `key` ist `attrs.speaker` («A»), `fallback` das
 * gespeicherte Label («Person A»). `key` kommt aus dem Dokument und ist deshalb
 * ungeprüft.
 */
export function resolveSpeakerName(key: unknown, fallback: string, names?: SpeakerNames): string {
  if (typeof key !== 'string' || !names || !Object.hasOwn(names, key)) return fallback
  return names[key]
}

/** Für Lesewege, die nur das Label kennen (Suchindex): «Person A» → «A». */
export function speakerKeyFromLabel(label: string): string | null {
  return /^Person ([A-Z]+)$/.exec(label)?.[1] ?? null
}
