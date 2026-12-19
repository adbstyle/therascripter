import { existsSync, readFileSync, unlinkSync } from 'fs'
import { join } from 'path'
import { cpus } from 'os'
import { app } from 'electron'
import type { TranscriptWord } from '../../../shared/types'
import { runSubprocess } from '../../utils/subprocess'
import { filterSpecialTokens, mergeSubTokens } from '../token-processing'
import type { WhisperToken } from '../token-processing'
import { throwIfToolBlocked } from '../../services/ToolHealthService'
import type { AsrEngine, AsrTranscribeRequest } from './AsrEngine'

interface WhisperSegment {
  timestamps: { from: string; to: string }
  offsets: { from: number; to: number }
  text: string
  tokens: WhisperToken[]
}

interface WhisperJsonOutput {
  transcription: WhisperSegment[]
}

// Progress line format: "whisper_print_progress_callback: progress =  42%"
const PROGRESS_REGEX = /progress\s*=\s*(\d+)%/

// Exported for testing. Builds the whisper-cli argument list (sans the leading
// nice-wrapper). Centralised so unit tests can assert on the flag set and an
// integration test can verify the local whisper-cli still recognises every
// flag we pass.
export function buildWhisperArgs(
  modelPath: string,
  audioPath: string,
  threadCount: number
): string[] {
  return [
    '-m',
    modelPath,
    '-f',
    audioPath,
    '-l',
    'de',
    // ADR-006: prevents inter-window prompt-conditioning loops. Equivalent to
    // the (long-removed) --no-context / -nc flag but uses the supported
    // --max-context API. `0` means "carry no text context across 30 s
    // windows", i.e. each window starts fresh — exactly what we want.
    '-mc',
    '0',
    '-pp', // --print-progress
    '-ojf', // --output-json-full (includes word-level timestamps)
    '-t',
    String(threadCount)
  ]
}

// Pull `error: …` lines out of whisper-cli's stderr regardless of exit code.
// whisper-cli surfaces fatal argument errors (e.g. unknown flag) on stderr
// AND exits 0, which means the standard `code !== 0` branch can't be relied
// on alone — we need an independent stderr sniff to avoid silent failures.
function extractWhisperErrorLines(stderr: string): string[] {
  return stderr
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^error:/i.test(line) || /\bunknown argument\b/i.test(line))
}

// Exported for testing: whisper-JSON → Wörter auf der Zeitachse der Eingabedatei.
// Pipeline: filter specials → merge sub-tokens.
export function whisperOutputToWords(output: WhisperJsonOutput): TranscriptWord[] {
  const allTokens: WhisperToken[] = []
  for (const segment of output.transcription) {
    allTokens.push(...segment.tokens)
  }
  return mergeSubTokens(filterSpecialTokens(allTokens))
}

export class WhisperCppEngine implements AsrEngine {
  readonly runtime = 'whisper-cpp' as const
  readonly inputSampleRate = 48000 as const
  readonly carryFillerPunctuation = false

  // 4× die gestitchte Dauer, mindestens 60 s (unverändert seit ADR-007)
  timeoutMs(durationSec: number): number {
    return Math.max(durationSec * 4 * 1000, 60_000)
  }

  binaryPath(): string {
    if (app.isPackaged) {
      return join(process.resourcesPath, 'whisper', 'bin', 'whisper-cli')
    }
    return join(app.getAppPath(), 'resources', 'whisper', 'bin', 'whisper-cli')
  }

  missingBinaryMessage(binaryPath: string): string {
    // Entwicklung: scripts/setup-whisper.sh. Der Pfad landet im Log; die
    // Sitzungskarte zeigt die Meldung ohne Pfad (stripAbsolutePaths)
    return `whisper-cli binary nicht gefunden: ${binaryPath}. Bitte prüfen Sie die Installation.`
  }

  async transcribe(request: AsrTranscribeRequest): Promise<TranscriptWord[]> {
    const output = await this.runWhisper(request)
    return whisperOutputToWords(output)
  }

  private async runWhisper({
    modelPath,
    wavPath,
    timeoutMs,
    onProgress,
    signal
  }: AsrTranscribeRequest): Promise<WhisperJsonOutput> {
    // whisper.cpp writes JSON to {audioPath}.json when using -ojf
    const threadCount = Math.min(8, Math.max(1, cpus().length))
    const args = buildWhisperArgs(modelPath, wavPath, threadCount)
    const jsonPath = wavPath + '.json'

    let result
    try {
      // stdout is ignored — whisper.cpp writes JSON to file (-ojf), not
      // stdout. Piping stdout without reading it causes a deadlock when the
      // pipe buffer fills.
      result = await runSubprocess({
        bin: this.binaryPath(),
        args,
        nice: 10, // QoS (NFR-23)
        timeoutMs,
        signal,
        stdout: 'ignore',
        onStderrLine: (line) => {
          const match = PROGRESS_REGEX.exec(line)
          if (match) {
            onProgress(parseInt(match[1], 10) / 100)
          }
        }
      })
    } catch (error) {
      throw new Error(
        `whisper-cli konnte nicht gestartet werden: ${error instanceof Error ? error.message : String(error)}`
      )
    }

    // finally räumt die whisper-JSON (enthält das volle Transkript — PHI!)
    // auf ALLEN Pfaden weg: Erfolg, Timeout, Abort und Fehler. Vorher blieb
    // sie auf Timeout/Abort/Fehler liegen.
    try {
      if (result.aborted) {
        throw new Error('Verarbeitung reagiert nicht mehr')
      }
      if (result.timedOut) {
        throw new Error(`Transkription abgebrochen: Timeout nach ${Math.round(timeoutMs / 1000)}s`)
      }

      const stderrErrors = extractWhisperErrorLines(result.stderr)
      const stderrSummary =
        stderrErrors.length > 0 ? stderrErrors.join('; ') : result.stderr.slice(-500).trim()

      if (result.code !== 0) {
        // Von macOS blockiert? Dann eine verständliche Meldung statt «Exit Code null» (#168)
        await throwIfToolBlocked('asr', result)
        throw new Error(
          `whisper-cli Fehler (Exit Code ${result.code}): ${stderrSummary || '(keine stderr-Ausgabe)'}`
        )
      }

      // whisper-cli exits 0 even when fatal argument errors are printed to
      // stderr (e.g. unknown flag → prints help → exits 0). Surface those
      // explicitly instead of letting the generic "no JSON output" path
      // mask the real cause.
      if (stderrErrors.length > 0) {
        throw new Error(
          `whisper-cli meldete einen Fehler trotz Exit-Code 0: ${stderrErrors.join('; ')}`
        )
      }

      if (!existsSync(jsonPath)) {
        throw new Error(
          `whisper-cli hat keine JSON-Ausgabe erzeugt${stderrSummary ? ` — stderr: ${stderrSummary}` : ''}`
        )
      }

      try {
        const jsonContent = readFileSync(jsonPath, 'utf-8')
        return JSON.parse(jsonContent) as WhisperJsonOutput
      } catch (error) {
        throw new Error(
          `JSON-Ausgabe konnte nicht gelesen werden: ${error instanceof Error ? error.message : String(error)}`
        )
      }
    } finally {
      try {
        unlinkSync(jsonPath)
      } catch {
        /* cleanup failure is non-fatal */
      }
    }
  }
}

// Parse "HH:MM:SS,mmm" or "HH:MM:SS.mmm" to seconds
function parseTimestamp(ts: string): number {
  const match = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(ts)
  if (!match) return 0

  const hours = parseInt(match[1], 10)
  const minutes = parseInt(match[2], 10)
  const seconds = parseInt(match[3], 10)
  const millis = parseInt(match[4], 10)

  return hours * 3600 + minutes * 60 + seconds + millis / 1000
}

export { parseTimestamp }
