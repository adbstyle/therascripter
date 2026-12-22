import { useEffect, useRef } from 'react'
import { useLiveQuery } from './useLiveQuery'
import type { SpeakerNames } from '../../../shared/types/Speakers'

type NamesBySession = Record<string, SpeakerNames>

const NO_NAMES: NamesBySession = {}

/**
 * Sprechernamen mehrerer Sitzungen (#257), aus Sicht von `dossierId`, sonst des
 * jeweils zuerst zugeordneten Dossiers. Folgt jeder Zuordnung; ohne Sitzungen
 * keine Abfrage. Abfragen laufen nacheinander — eine späte Antwort zu früheren
 * Sitzungen verdrängt deshalb nie eine neuere.
 */
export function useSpeakerNames(sessionIds: string[], dossierId?: string): NamesBySession {
  const shown = useRef(NO_NAMES)
  // Die 500 IDs je Abfrage reichen immer: Suchergebnisse nennen höchstens 100 Sitzungen
  const { data, refresh } = useLiveQuery<NamesBySession>(
    async () => {
      const next =
        sessionIds.length > 0 ? await window.api.speakers.names(sessionIds, dossierId) : NO_NAMES
      shown.current = shareNames(shown.current, next)
      return shown.current
    },
    [
      (cb) => window.api.sessions.onChanged(() => cb()),
      (cb) => window.api.dossiers.onChanged(() => cb())
    ],
    NO_NAMES
  )

  const wanted = JSON.stringify([sessionIds, dossierId])
  const loaded = useRef(wanted)
  useEffect(() => {
    if (loaded.current === wanted) return
    loaded.current = wanted
    void refresh()
  }, [wanted, refresh])

  return data
}

/** Unveränderte Namen behalten ihre Identität — memoisierte Zeilen rendern nicht neu. */
function shareNames(prev: NamesBySession, next: NamesBySession): NamesBySession {
  if (JSON.stringify(prev) === JSON.stringify(next)) return prev
  return Object.fromEntries(
    Object.entries(next).map(([id, names]) => [
      id,
      JSON.stringify(prev[id]) === JSON.stringify(names) ? prev[id] : names
    ])
  )
}
