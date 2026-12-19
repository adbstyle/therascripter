import { existsSync, readFileSync, statSync, unlinkSync } from 'fs'
import type { Task } from '../../shared/types'
import type {
  DiarizationData,
  StitchMap,
  TranscriptData,
  TranscriptWord,
  TranscriptSegment
} from '../../shared/types'
import type { TaskExecutor, ExecutorRuntime } from '../services/task-executors'
import { SessionService } from '../services/SessionService'
import { getDatabase } from '../db/connection'
import { getSettings } from '../services/SettingsService'
import {
  getActiveModelId,
  getActiveModelPath,
  getModelById
} from '../services/ModelDownloadService'
import { writeFileAtomic } from '../utils/file-ops'
import { removeFillerWords, rebuildSegments } from './filler-removal'
import { stitchSpeechSegments } from '../services/AudioStitchService'
import type { StitchedAudio } from '../services/AudioStitchService'
import { remapStitchedTimestamp, remapStitchedWordInterval } from './timestamp-remap'
import { resolveAsrEngine } from './asr/resolve-engine'

/**
 * Pipeline-Schritt «transcription»: Sitzung laden, Sprech-Abschnitte
 * stitchen, die ASR-Laufzeit des aktiven Modells aufrufen, Füllwörter
 * entfernen, Zeiten auf die Originalaufnahme zurückrechnen, schreiben.
 * Welches Programm transkribiert, entscheidet allein das Feld `runtime` des
 * aktiven Modells im Katalog (`resolveAsrEngine`).
 */
export class TranscriptionExecutor implements TaskExecutor {
  private getModelPath(): string {
    const path = getActiveModelPath('asr')
    if (path === null) {
      throw new Error(
        'Kein aktives Transkriptions-Modell — bitte ein Modell unter Einstellungen → Modelle aktivieren.'
      )
    }
    return path
  }

  async execute(
    task: Task,
    onProgress: (progress: number) => void,
    signal?: AbortSignal,
    runtime?: ExecutorRuntime
  ): Promise<void> {
    const modelPath = this.getModelPath()
    const activeAsrId = getActiveModelId('asr')
    const engine = resolveAsrEngine(activeAsrId === null ? null : getModelById(activeAsrId))
    const binaryPath = engine.binaryPath()

    if (!existsSync(binaryPath)) {
      throw new Error(engine.missingBinaryMessage(binaryPath))
    }

    if (!existsSync(modelPath)) {
      throw new Error(
        `Transkriptions-Modell nicht gefunden: ${modelPath}. Bitte laden Sie das Modell herunter.`
      )
    }

    const db = getDatabase()
    const sessionService = new SessionService(db)
    const session = sessionService.getSession(task.sessionId)

    if (!session?.audioPath) {
      throw new Error(`Session ${task.sessionId} hat keinen Audio-Pfad`)
    }
    if (!existsSync(session.audioPath)) {
      throw new Error(`Audiodatei nicht gefunden: ${session.audioPath}`)
    }
    if (!session.diarizationPath) {
      throw new Error(
        `Session ${task.sessionId} hat keinen Diarization-Pfad — Pipeline-Reihenfolge falsch?`
      )
    }
    if (!existsSync(session.diarizationPath)) {
      throw new Error(`Diarization-Datei nicht gefunden: ${session.diarizationPath}`)
    }

    // Load diarization output (ADR-007: Pyannote runs first, ASR consumes its output)
    const diarization = JSON.parse(
      readFileSync(session.diarizationPath, 'utf-8')
    ) as DiarizationData

    // Estimate original audio duration from WAV header (same heuristic as PyannoteSidecar)
    const audioStats = statSync(session.audioPath)
    const WAV_HEADER_SIZE = 44
    const audioDurationEstimate = Math.max(0, audioStats.size - WAV_HEADER_SIZE) / (48000 * 2) // 48kHz 16-bit mono

    // Empty-speech short-circuit: if Pyannote found no speech, skip the whole
    // stitch+ASR round-trip and write an empty transcript. AlignmentService
    // and AnonymizationService handle empty input gracefully so the pipeline
    // reaches 'review' status (Erfolgskriterium #2).
    if (diarization.speakers.length === 0) {
      console.log(
        `[TranscriptionExecutor] Pyannote reported no speech for session ${task.sessionId} — ` +
          `skipping stitch+ASR, writing empty transcript`
      )
      const emptyTranscript: TranscriptData = {
        words: [],
        segments: [],
        metadata: {
          // wie der normale Pfad: das aktive Modell, nicht das Werkzeug
          model: getSettings().get('activeModels').transcription ?? 'unknown',
          language: 'de',
          duration: audioDurationEstimate
        }
      }
      const transcriptPath = sessionService.generateTranscriptPath(task.sessionId)
      writeFileAtomic(transcriptPath, JSON.stringify(emptyTranscript))
      sessionService.updateSession(task.sessionId, { transcriptPath })
      onProgress(1)
      return
    }

    // Important: declare stitched BEFORE the try so the finally block can clean
    // up even if stitchSpeechSegments throws after partial-write of the stitched
    // WAV (e.g. Stitch-Abbruch mid-copy). Initialize as undefined; assign inside
    // the try.
    let stitched: StitchedAudio | undefined

    try {
      stitched = await stitchSpeechSegments(
        session.audioPath,
        diarization.speakers,
        audioDurationEstimate,
        signal,
        undefined,
        engine.inputSampleRate
      )

      // Timeout from the STITCHED duration (ASR input); the engine decides
      // the factor and floor (Laufzeit-spezifisch).
      const stitchedDurationSec = stitched.stitchMap.stitchedDurationSec
      const timeoutMs = engine.timeoutMs(stitchedDurationSec)

      // Retune the watchdog to the stitched duration. The orchestrator
      // initially configured the threshold from the original audio length,
      // which is overly generous on sparse-speech inputs (e.g. 1h recording
      // → 5min speech). After stitching, the actual ASR input is the
      // 5min stream and 5%-progress events are spaced ~3s apart.
      runtime?.setAudioDurationSec(stitchedDurationSec)

      // Run the ASR runtime on the stitched WAV
      const words = await engine.transcribe({
        modelPath,
        wavPath: stitched.wavPath,
        timeoutMs,
        durationSec: stitchedDurationSec,
        onProgress,
        signal,
        liveness: runtime
      })

      // Apply filler removal — operates in stitched timeline
      const stitchedTranscript = buildStitchedTranscript(words, engine.carryFillerPunctuation)

      // Remap all timestamps back to original audio's wall-clock timeline
      const transcript = remapTranscript(
        stitchedTranscript,
        stitched.stitchMap,
        audioDurationEstimate
      )

      const transcriptPath = sessionService.generateTranscriptPath(task.sessionId)
      writeFileAtomic(transcriptPath, JSON.stringify(transcript))
      sessionService.updateSession(task.sessionId, { transcriptPath })
    } finally {
      // Clean up stitched WAV (best-effort). `stitched` may still be undefined
      // if stitchSpeechSegments threw before assigning.
      try {
        if (stitched && existsSync(stitched.wavPath)) unlinkSync(stitched.wavPath)
      } catch {
        // intentionally swallowed — temp file cleanup
      }
    }
  }
}

// Wörter der Laufzeit → Transkript auf der Zeitachse der gestitchten Datei:
// remove fillers → rebuild segments.
function buildStitchedTranscript(
  words: TranscriptWord[],
  carryPunctuation: boolean
): TranscriptData {
  const cleanedWords = removeFillerWords(words, { carryPunctuation })
  const segments = rebuildSegments(cleanedWords)

  const duration = cleanedWords.length > 0 ? cleanedWords[cleanedWords.length - 1].end : 0

  // Belt-and-braces — getModelPath() already throws if no model is active, so
  // this fallback is unreachable in practice but keeps the type narrow.
  const activeAsrId = getSettings().get('activeModels').transcription ?? 'unknown'

  return {
    words: cleanedWords,
    segments,
    metadata: {
      model: activeAsrId,
      language: 'de',
      duration
    }
  }
}

/**
 * Remap a transcript whose word/segment timestamps live in the stitched-WAV's
 * timeline to the original audio's wall-clock timeline. The downstream
 * AlignmentService aligns words against pyannote's diarization which uses
 * original-audio timestamps, so this remap is required after the inversion
 * (ADR-007 / Issue #78).
 */
function remapTranscript(
  transcript: TranscriptData,
  map: StitchMap,
  originalDurationSec: number
): TranscriptData {
  // Words are remapped as intervals: independent scalar remapping of start/end
  // injects elided silence into words that span a stitch seam (see
  // remapStitchedWordInterval). Segments keep scalar remapping — a sentence
  // may legitimately span a seam (= pause); only the atomic word may not.
  const remappedWords: TranscriptWord[] = (transcript.words ?? []).map((w) => ({
    ...w,
    ...remapStitchedWordInterval(w.start, w.end, map)
  }))

  const remappedSegments: TranscriptSegment[] = (transcript.segments ?? []).map((s) => ({
    ...s,
    start: remapStitchedTimestamp(s.start, map),
    end: remapStitchedTimestamp(s.end, map)
  }))

  return {
    words: remappedWords,
    segments: remappedSegments,
    metadata: {
      ...transcript.metadata,
      duration: originalDurationSec, // wall-clock duration, not stitched
      stitchMap: map
    }
  }
}
