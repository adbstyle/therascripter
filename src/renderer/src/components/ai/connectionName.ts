import { hasControlChars, isBlankDossierText } from '../../../../shared/utils/dossier-normalize'
import { AI_REQUEST_TEXTS as T } from './aiTexts'

/** Meldung am Namensfeld einer Verbindung; ob der Name vergeben ist, prüft der Main-Prozess. */
export function connectionNameError(name: string): string | undefined {
  if (isBlankDossierText(name)) return T.nameEmpty
  if (hasControlChars(name)) return T.nameInvalid
  return undefined
}
