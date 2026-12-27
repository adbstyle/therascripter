import type { AiOverview } from '../../../shared/types/AiConnection'
import { useLiveQuery, type LiveQuery } from './useLiveQuery'

/** Stand der KI-Verbindungen (#260), neu geladen bei `ai:changed`. */
export function useAiOverview(): LiveQuery<AiOverview | null> {
  return useLiveQuery<AiOverview | null>(
    () => window.api.ai.overview(),
    [(cb) => window.api.ai.onChanged(() => cb())],
    null
  )
}
