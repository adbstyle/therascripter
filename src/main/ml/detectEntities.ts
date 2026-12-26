import { existsSync } from 'fs'
import { join } from 'path'
import { app } from 'electron'
import type { TranscriptSegment } from '../../shared/types'
import type { BlocklistEntry, MergedEntity, NerServiceOutput } from '../../shared/types/NerTypes'
import { runSubprocess } from '../utils/subprocess'
import { getDataDir } from '../db/connection'
import { throwIfToolBlocked } from '../services/ToolHealthService'
import { runRegexEngine } from './regex-patterns'
import { mergeEntities } from './entity-merger'
import { resolvePythonSidecar } from './resolve-python'
import { parseSidecarStderrLine } from './sidecar-stderr'

/**
 * Erkennung der zu ersetzenden Stellen: NER, Regex und Sperrliste. Gemeinsam
 * für die Verarbeitung von Sitzungen (`AnonymizationService`) und die
 * Pseudonymisierung von Notizen (#265).
 */

export interface DetectEntitiesInput {
  /** JSON-Datei mit denselben Segmenten; der Python-Prozess liest nur Dateien. */
  transcriptPath: string
  segments: TranscriptSegment[]
  loadBlocklist: () => BlocklistEntry[]
  /** Meldet 0.05 bis 0.70. */
  onProgress: (progress: number) => void
  signal?: AbortSignal
  onHeartbeat?: () => void
  /** Siehe `mergeEntities`; Standard: verwerfen. */
  partialWords?: 'drop' | 'expand'
}

export async function detectEntities(input: DetectEntitiesInput): Promise<MergedEntity[]> {
  const { segments, onProgress } = input
  onProgress(0.05)
  const nerEntities = await runNerSidecar(
    input.transcriptPath,
    (nerProgress) => onProgress(0.05 + nerProgress * 0.45),
    input.signal,
    input.onHeartbeat
  )
  onProgress(0.5)
  const regexEntities = runRegexEngine(segments)
  onProgress(0.55)
  const blocklistEntries = input.loadBlocklist()
  onProgress(0.6)
  // Vorrang: NER > Sperrliste > Regex
  const merged = mergeEntities(
    nerEntities,
    regexEntities,
    blocklistEntries,
    segments,
    input.partialWords
  )
  onProgress(0.7)
  return merged
}

async function runNerSidecar(
  transcriptPath: string,
  onProgress: (progress: number) => void,
  signal?: AbortSignal,
  onHeartbeat?: () => void
): Promise<NerServiceOutput['entities']> {
  const { bin, args: prefixArgs } = resolvePythonSidecar('ner_service.py')

  if (!existsSync(bin)) {
    throw new Error(`NER-Binary nicht gefunden: ${bin}. Bitte prüfen Sie die Installation.`)
  }

  const modelDir = join(getDataDir(), 'models', 'ner')
  const args = [...prefixArgs, '--transcript', transcriptPath, '--model-dir', modelDir]

  // Harte Obergrenze gegen einen wirklich weggelaufenen Prozess. Seit dem
  // [HEARTBEAT] (siehe sidecar-stderr.ts) ist der Watchdog kein Zeitlimit
  // mehr, sondern nur noch ein Liveness-Check — dieses Timeout ist die
  // einzige Wall. 5 Minuten reichten
  // dafür nicht: ein Lauf auf einer 8-GB-Maschine mit vollem Swap brauchte
  // 281 s allein für Modell-Load + Inferenz eines einseitigen PDFs. 15 min
  // gibt auch dem Worst Case Luft, ohne die Queue unbegrenzt zu blockieren.
  const timeoutMs = 900_000

  let result
  try {
    result = await runSubprocess({
      bin,
      args,
      nice: 10, // QoS (NFR-23)
      timeoutMs,
      signal,
      env: {
        OMP_NUM_THREADS: '4',
        MKL_NUM_THREADS: '4',
        // Kein pyc-Nachschreiben ins signierte Bundle — siehe PyannoteSidecar.
        PYTHONDONTWRITEBYTECODE: '1'
      },
      onStderrLine: (line) => {
        const event = parseSidecarStderrLine(line)
        if (event?.kind === 'progress') {
          onProgress(event.progress)
        } else if (event?.kind === 'heartbeat') {
          onHeartbeat?.()
        }
      }
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (message.includes('ENOENT')) {
      throw new Error(
        app.isPackaged
          ? `NER-Binary nicht ausführbar: ${bin}. Bitte prüfen Sie die Installation.`
          : 'Python 3 nicht gefunden. Bitte installieren Sie Python 3.10+ oder führen Sie scripts/setup-ner.sh aus.'
      )
    }
    throw new Error(`NER konnte nicht gestartet werden: ${message}`)
  }

  if (result.aborted) {
    throw new Error('Verarbeitung reagiert nicht mehr')
  }
  if (result.timedOut) {
    throw new Error(`NER-Verarbeitung abgebrochen: Timeout nach ${Math.round(timeoutMs / 1000)}s`)
  }
  if (result.code !== 0) {
    // Von macOS blockiert? Dann eine verständliche Meldung statt «Exit Code null» (#168)
    await throwIfToolBlocked('python', result)
    const errorLines = result.stderr
      .split('\n')
      .filter(
        (line) =>
          line.startsWith('Fehler:') ||
          line.includes('Error') ||
          line.includes('error') ||
          line.includes('failed')
      )
    const errorDetail = errorLines.length > 0 ? errorLines.join('; ') : result.stderr.slice(-500)
    throw new Error(`NER Fehler (Exit Code ${result.code}): ${errorDetail}`)
  }

  try {
    const parsed = JSON.parse(result.stdout) as NerServiceOutput
    return parsed.entities
  } catch (parseError) {
    throw new Error(
      `NER-Ausgabe konnte nicht verarbeitet werden: ${parseError instanceof Error ? parseError.message : String(parseError)}`
    )
  }
}
