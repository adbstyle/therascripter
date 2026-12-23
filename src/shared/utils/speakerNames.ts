import type { SpeakerNames, SpeakerView } from '../types/Speakers'
import type { ViewMode } from '../types/ViewMode'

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

/**
 * Bei mehreren Dossiers: aus wessen Sicht die Sprechernamen einer Textkopie oder
 * Markdown-Datei gelten; null, wenn es nichts zu klären gibt. Pseudonymisiert
 * ohne Namen: Die Markdown-Datei verweist auf ihre Überschrift «Patientendossier n»
 * (`dossiers` deshalb in derselben Reihenfolge), die Textkopie führt keine Dossiers auf.
 */
export function speakerScopeNote(input: {
  form: 'text' | 'markdown'
  viewMode: ViewMode
  speakerNames: SpeakerNames
  dossiers: readonly { id: string; firstName: string; lastName: string }[]
  dossierId: string | null
}): string | null {
  const { form, viewMode, speakerNames, dossiers, dossierId } = input
  const index = dossiers.findIndex((dossier) => dossier.id === dossierId)
  if (dossiers.length < 2 || index < 0 || Object.keys(speakerNames).length === 0) return null
  if (viewMode === 'plain') {
    const { firstName, lastName } = dossiers[index]
    return `Sprechernamen aus der Sicht von «Patientendossier: ${firstName} ${lastName}».`
  }
  return form === 'markdown'
    ? `Sprechernamen aus der Sicht von «Patientendossier ${index + 1}».`
    : `Sprechernamen aus der Sicht eines von ${dossiers.length} Patientendossiers.`
}
