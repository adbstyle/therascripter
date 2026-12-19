import type { SearchModelState } from '../../../shared/types/Search'
import {
  SEARCH_MODEL_FAILURE_TEXT,
  SEARCH_MODEL_WAIT_TEXT
} from '../../../shared/search-model-texts'
import { formatAttemptTime } from './searchModelStatus'

/**
 * Texte zum Zustand eines Modells, das Therascript selbst im Hintergrund
 * nachlädt (`backgroundDownload`, z. B. Cohere Transcribe 2) — für seine Karte
 * in Einstellungen → Modelle. Zustände und Wartegründe teilt es mit dem
 * Suchmodell (`ModelProvisioner`), nur die Sätze nennen kein bestimmtes Modell.
 */
export function describeBackgroundModel(state: SearchModelState): string {
  switch (state.status) {
    case 'ready':
      return 'Liegt auf Ihrem Mac.'
    case 'waiting':
      return (state.reason === 'busy' || state.reason === 'queued') && state.nextAttemptAt
        ? `${SEARCH_MODEL_WAIT_TEXT[state.reason]} Nächste Prüfung um ${formatAttemptTime(state.nextAttemptAt)}.`
        : SEARCH_MODEL_WAIT_TEXT[state.reason]
    case 'downloading':
      return `Therascript lädt das Modell im Hintergrund (${state.progress} %).`
    case 'retry-scheduled':
      return `${failureText(state.reason)} Therascript versucht es von selbst erneut.`
    case 'failed':
      return `${failureText(state.reason)} Therascript versucht es weiterhin alle 6 Stunden von selbst.`
    case 'unpublished':
      return 'Noch nicht verfügbar. Das Modell wird mit einer der nächsten Versionen bereitgestellt.'
  }
}

function failureText(reason: keyof typeof SEARCH_MODEL_FAILURE_TEXT): string {
  // Der Text zum Speicherplatz nennt beim Suchmodell dessen Grösse
  if (reason === 'disk-space') return 'Auf dem Mac ist nicht genügend Speicherplatz frei.'
  return SEARCH_MODEL_FAILURE_TEXT[reason]
}
