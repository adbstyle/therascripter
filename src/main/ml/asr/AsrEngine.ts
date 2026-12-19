import type { TranscriptWord } from '../../../shared/types'
import type { AsrRuntime } from '../../../shared/model-catalog'

export interface AsrTranscribeRequest {
  modelPath: string
  /** Die gestitchte WAV — das Programm sieht nie die Originalaufnahme (ADR-007). */
  wavPath: string
  timeoutMs: number
  onProgress: (progress: number) => void
  signal?: AbortSignal
}

/**
 * Eine ASR-Laufzeit: ein gebündeltes Programm samt dem Wissen, wie man es
 * aufruft und seine Ausgabe liest. Alles davor und danach (Stitching,
 * Füllwörter, Segmente, Zeit-Rückrechnung, Schreiben) gehört dem
 * `TranscriptionExecutor` und ist für jede Laufzeit gleich.
 */
export interface AsrEngine {
  readonly runtime: AsrRuntime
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
