import type { TranscriptWord } from '../../../shared/types'
import type { AsrRuntime } from '../../../shared/model-catalog'
import type { StitchSampleRate } from '../../services/AudioStitchService'

/** Watchdog-Zugriff der Laufzeit (Teil von ExecutorRuntime). */
export interface AsrLiveness {
  /** Lebenszeichen ohne Fortschritt. */
  heartbeat(): void
  /** Stall-Schwelle direkt setzen, Millisekunden. */
  setStallThresholdMs(thresholdMs: number): void
}

export interface AsrTranscribeRequest {
  modelPath: string
  /** Die gestitchte WAV — das Programm sieht nie die Originalaufnahme (ADR-007). */
  wavPath: string
  timeoutMs: number
  /** Dauer der gestitchten Datei in Sekunden (für Fortschritt und Schwellen). */
  durationSec: number
  onProgress: (progress: number) => void
  signal?: AbortSignal
  /** Fehlt ausserhalb der TaskQueue (Tests, Werkzeuge). */
  liveness?: AsrLiveness
}

/**
 * Eine ASR-Laufzeit: ein gebündeltes Programm samt dem Wissen, wie man es
 * aufruft und seine Ausgabe liest. Alles davor und danach (Stitching,
 * Füllwörter, Segmente, Zeit-Rückrechnung, Schreiben) gehört dem
 * `TranscriptionExecutor` und ist für jede Laufzeit gleich.
 */
export interface AsrEngine {
  readonly runtime: AsrRuntime
  /** Abtastrate, in der der Stitch die Datei für dieses Programm schreibt. */
  readonly inputSampleRate: StitchSampleRate
  /**
   * Hängen am Wort Satzzeichen, die beim Entfernen eines Füllworts erhalten
   * bleiben müssen (crispasr: «Äh,» / «äh.»)? Bei whisper-cli bleibt der
   * Filter unverändert, damit dessen Transkripte gleich bleiben.
   */
  readonly carryFillerPunctuation: boolean
  /** Harte Zeitgrenze für einen Lauf auf `durationSec` Sekunden Audio. */
  timeoutMs(durationSec: number): number
  /** Absoluter Pfad des gebündelten Programms (gepackt oder Entwicklung). */
  binaryPath(): string
  /** Meldung, wenn das Programm fehlt. Der Pfad landet im Log, nicht auf der Karte. */
  missingBinaryMessage(binaryPath: string): string
  /**
   * Transkribiert die WAV und liefert Wörter auf der Zeitachse DIESER Datei
   * (Sekunden), in Sprechreihenfolge, vor der Füllwort-Bereinigung. Wirft mit
   * einer deutschen Meldung bei Abbruch, Timeout und Programmfehler.
   */
  transcribe(request: AsrTranscribeRequest): Promise<TranscriptWord[]>
}
