import { useCallback, useEffect, useRef, useState } from 'react'
import { AudioRecorder } from '../services/AudioRecorder'
import { createValueStore, type ValueStore } from '../utils/valueStore'
import type { MicrophoneStatus } from '../../../shared/types/Microphone'
import type { RecordingStartOptions, RecordingStartResult } from '../../../shared/types/IpcApi'

interface UseRecordingResult {
  isRecording: boolean
  /** Ein Start ist unterwegs, die Aufnahme läuft noch nicht. */
  isStarting: boolean
  /** Sitzung der laufenden Aufnahme (Epic #192: «Zuletzt geöffnet», Dossier-Zuordnung). */
  sessionId: string | null
  /** #206 — Patientendossier, dem die laufende Aufnahme beim Start zugeordnet wurde. */
  dossierId: string | null
  // Pegel und Dauer liegen bewusst NICHT im React-State: sonst rendert die
  // ganze App mit jedem Wert neu (Issue #140) — beim Pegel ~60× pro Sekunde.
  // Nur die Anzeigen abonnieren sie (VUMeter, RecordingSessionCard, RecordingBar).
  /** Live-Pegel: RMS 0–1, ein Wert pro ~16-ms-Fenster des Worklets */
  level: ValueStore<number>
  /** Aufnahmedauer in Sekunden, sekündlich vom Main-Prozess */
  duration: ValueStore<number>
  error: string | null
  /**
   * Startet eine Aufnahme, optional aus einem Patientendossier heraus (#206).
   * Liefert die Antwort des Main-Prozesses (u. a. ob die Zuordnung gelang),
   * null, wenn keine Aufnahme startete.
   */
  startRecording: (options?: RecordingStartOptions) => Promise<RecordingStartResult | null>
  stopRecording: () => Promise<void>
}

interface UseRecordingOptions {
  /**
   * Mikrofon-Status, den der Aufnahmestart festgestellt hat (Issue #161). Bei
   * einer Ablehnung zeigt der Aufrufer einen bleibenden Hinweis mit dem Weg
   * über die Systemeinstellungen statt eines 3-s-Toasts; eine erteilte
   * Berechtigung räumt einen veralteten Hinweis.
   */
  onMicrophoneStatus?: (status: MicrophoneStatus) => void
}

export function useRecording({ onMicrophoneStatus }: UseRecordingOptions = {}): UseRecordingResult {
  const [isRecording, setIsRecording] = useState(false)
  const [isStarting, setIsStarting] = useState(false)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [dossierId, setDossierId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const recorderRef = useRef<AudioRecorder | null>(null)
  const startingRef = useRef(false)
  const stoppingRef = useRef(false)
  // Lazy-Initializer: ein Store pro Hook-Instanz, nicht pro Render
  const [level] = useState(() => createValueStore(0))
  const [duration] = useState(() => createValueStore(0))
  // Ref statt Dependency: startRecording bleibt stabil, auch wenn der
  // Aufrufer den Callback bei jedem Render neu erzeugt.
  const onMicrophoneStatusRef = useRef(onMicrophoneStatus)
  onMicrophoneStatusRef.current = onMicrophoneStatus

  const stopRecording = useCallback(async () => {
    if (stoppingRef.current) return
    stoppingRef.current = true

    try {
      if (recorderRef.current) {
        await recorderRef.current.stop()
        recorderRef.current = null
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fehler beim Stoppen der Aufnahme')
    } finally {
      setIsRecording(false)
      setSessionId(null)
      setDossierId(null)
      duration.set(0)
      level.set(0)
      stoppingRef.current = false
    }
  }, [duration, level])

  const startRecording = useCallback(
    async (options?: RecordingStartOptions) => {
      // Zweite Aufnahme bleibt blockiert (der Main-Prozess lehnt sie ebenso ab)
      if (startingRef.current || recorderRef.current) return null
      startingRef.current = true
      setIsStarting(true)

      setError(null)
      // Ein verspätetes Dauer-Event der vorigen Aufnahme (nach dem Reset beim
      // Stopp) darf die neue Karte nicht mit der alten Zeit starten lassen.
      duration.set(0)

      try {
        // Vor getUserMedia klären: Ist noch nichts festgelegt, fragt macOS
        // jetzt; nach einer Ablehnung fragt es nie wieder, dann bleibt nur der
        // Weg über die Systemeinstellungen. So entsteht auch keine Session.
        const micStatus = await window.api.microphone.ensureAccess()
        onMicrophoneStatusRef.current?.(micStatus)
        if (micStatus === 'denied' || micStatus === 'restricted') return null

        const recorder = new AudioRecorder()
        recorderRef.current = recorder
        const result = options?.dossierId
          ? await recorder.start(level.set, { dossierId: options.dossierId })
          : await recorder.start(level.set)
        setSessionId(result.sessionId)
        setDossierId(
          result.assignment === 'assigned' && options?.dossierId ? options.dossierId : null
        )
        setIsRecording(true)
        return result
      } catch (err) {
        recorderRef.current = null

        if (err instanceof DOMException && err.name === 'NotAllowedError') {
          onMicrophoneStatusRef.current?.('denied')
        } else if (err instanceof DOMException && err.name === 'NotFoundError') {
          setError('Kein Mikrofon gefunden. Bitte schliessen Sie ein Mikrofon an.')
        } else {
          setError(err instanceof Error ? err.message : 'Aufnahme konnte nicht gestartet werden')
        }
        return null
      } finally {
        startingRef.current = false
        setIsStarting(false)
      }
    },
    [duration, level]
  )

  // Listen for duration updates from main process
  useEffect(() => {
    if (!isRecording) return

    const cleanup = window.api.recording.onDuration(({ seconds }) => {
      duration.set(seconds)
    })

    return cleanup
  }, [isRecording, duration])

  // Listen for recording errors from main process
  useEffect(() => {
    if (!isRecording) return

    const cleanup = window.api.recording.onError(({ message }) => {
      setError(message)
    })

    return cleanup
  }, [isRecording])

  // Listen for auto-stop from main process (authoritative 2h timer)
  useEffect(() => {
    if (!isRecording) return

    const cleanup = window.api.recording.onAutoStopped(() => {
      if (stoppingRef.current) return
      stoppingRef.current = true

      // Main process already stopped recording — clean up renderer-side resources
      if (recorderRef.current) {
        recorderRef.current.stop().catch(() => {})
        recorderRef.current = null
      }
      setIsRecording(false)
      setSessionId(null)
      setDossierId(null)
      duration.set(0)
      level.set(0)
      stoppingRef.current = false
    })

    return cleanup
  }, [isRecording, duration, level])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (recorderRef.current) {
        recorderRef.current.stop().catch(() => {})
      }
    }
  }, [])

  return {
    isRecording,
    isStarting,
    sessionId,
    dossierId,
    level,
    duration,
    error,
    startRecording,
    stopRecording
  }
}
