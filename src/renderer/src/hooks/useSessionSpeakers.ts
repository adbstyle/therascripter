import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useLiveQuery } from './useLiveQuery'
import { useToast } from './useToast'
import { speakerNamesOf } from '../../../shared/utils/speakerNames'
import type { AssignSpeakerInput, SpeakerNames, SpeakerView } from '../../../shared/types/Speakers'

type AssignInput = Omit<AssignSpeakerInput, 'sessionId'>

export interface SessionSpeakers {
  /** null, bis die Zuordnung geladen ist. */
  view: SpeakerView | null
  names: SpeakerNames
  assign: (input: AssignInput) => void
  swap: (dossierId: string, speakerKeys: [string, string]) => void
  /** Aktueller Stand für Kopie und Export, einschliesslich laufender Änderungen. */
  loadCurrent: () => Promise<SpeakerView>
}

/**
 * Sprecherzuordnung einer geöffneten Sitzung aus Sicht eines Dossiers (#257).
 * Änderungen laufen nacheinander; angezeigt wird nur, was `view` danach liefert —
 * eine verspätete Antwort kann so keine neuere Wahl überdecken.
 */
export function useSessionSpeakers(sessionId: string, dossierId?: string): SessionSpeakers {
  const toast = useToast()
  const { data, error, refresh } = useLiveQuery<SpeakerView | null>(
    () => window.api.speakers.view(sessionId, dossierId),
    [
      (cb) => window.api.sessions.onChanged(() => cb()),
      (cb) => window.api.dossiers.onChanged(() => cb())
    ],
    null
  )

  // Ohne ersten Stand fehlen Tab, Namen und Auswahl — das bleibt sonst unerklärt
  const loadFailed = data === null && error !== null
  useEffect(() => {
    if (!loadFailed) return
    toast.error(
      'Die Sprechernamen konnten nicht geladen werden. Öffnen Sie die Transkription erneut.'
    )
  }, [loadFailed, toast])

  const loadedDossierId = useRef(dossierId)
  useEffect(() => {
    if (loadedDossierId.current === dossierId) return
    loadedDossierId.current = dossierId
    void refresh()
  }, [dossierId, refresh])

  // Gleicher Inhalt, gleiche Identität: `sessions:changed` kommt auch ohne neue
  // Zuordnung, und jeder Sprechername im Text hängt an `names`
  const serialized = JSON.stringify(data)
  const view = useMemo(() => JSON.parse(serialized) as SpeakerView | null, [serialized])
  const names = useMemo(() => (view ? speakerNamesOf(view) : {}), [view])

  const pending = useRef<Promise<void>>(Promise.resolve())
  const change = useCallback(
    (write: () => Promise<{ ok: boolean }>) => {
      pending.current = pending.current.then(async () => {
        const ok = await write().then(
          (result) => result.ok,
          () => false
        )
        if (!ok) toast.error('Der Sprecher konnte nicht zugeordnet werden.')
        void refresh()
      })
    },
    [refresh, toast]
  )

  const assign = useCallback(
    (input: AssignInput) => change(() => window.api.speakers.assign({ sessionId, ...input })),
    [change, sessionId]
  )
  const swap = useCallback(
    (inDossier: string, speakerKeys: [string, string]) =>
      change(() => window.api.speakers.swap(sessionId, inDossier, speakerKeys)),
    [change, sessionId]
  )
  const loadCurrent = useCallback(async () => {
    await pending.current
    return window.api.speakers.view(sessionId, dossierId)
  }, [sessionId, dossierId])

  return { view, names, assign, swap, loadCurrent }
}
