import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync } from 'fs'
import { dirname, join, basename, extname } from 'path'
import { cpus, totalmem } from 'os'
import { app } from 'electron'
import type { TranscriptWord } from '../../../shared/types'
import { runSubprocess } from '../../utils/subprocess'
import type { SubprocessResult } from '../../utils/subprocess'
import { throwIfToolBlocked } from '../../services/ToolHealthService'
import { getDataDir } from '../../db/connection'
import { DECIMATED_SAMPLE_RATE } from '../../services/pcm-decimate'
import type { AsrEngine, AsrTranscribeRequest } from './AsrEngine'
import { buildCrispAsrArgs } from './crispasr-args'
import { CrispAsrOutputError, parseCrispAsrOutput } from './crispasr-output'

/**
 * Lebenszeichen von crispasr (Phase 0, V5): Mit CRISPASR_COHERE_V2_BENCH
 * schreibt das Programm pro internem Stück (30–35 s Audio) eine Zeile
 * `cohere_v2: bench 34.40 s audio: mel …` auf stderr, auch mit `-np`. Nur
 * genau dieses Muster zählt: es gibt weitere `bench`-Zeilen (`bench kstep`).
 */
export const BENCH_LINE = /^cohere_v2: bench (\d+(?:\.\d+)?) s audio:/

/**
 * Zeilen, die einen Fehler belegen, auch bei Exit 0. Sie enthalten Pfade,
 * aber nie Transkript-Text (Phase 0: stderr enthielt in 60 Läufen nie Text).
 * Nur diese Zeilen gehen ins Log, nie der übrige stderr.
 */
const ERROR_LINES: RegExp[] = [
  /graph alloc failed/i,
  /compute failed/i,
  /^(crispasr(\[[\w-]+\])?: )?error:/i,
  /failed to (load|initialise|initialize|read)/i,
  /language '[^']*' is not supported/i,
  /cannot write JSON/i
]
// Auch bei Exit 0 ein Fehler: der Rechenweg ist gescheitert
const FATAL_ON_SUCCESS = /graph alloc failed|compute failed/i

/** Schwelle, solange das Programm lädt (Modell, Metal-Start): kein Lebenszeichen. */
const LOAD_STALL_MARGIN_MS = 60_000
/**
 * Schwelle ab dem ersten Lebenszeichen. Mit Batch 8 kommen die Zeilen in
 * Achtergruppen (eine Gruppe ≈ 4.4 min Audio, M5 Pro: bis 8 s Abstand); 180 s
 * lassen auf einem langsamen Mac rund 20× Reserve.
 */
const INFERENCE_STALL_MS = 180_000

/**
 * Auf Macs mit höchstens 8 GB RAM rechnet das Programm Stück für Stück
 * (`CRISPASR_COHERE_V2_BATCH=1`): Phase 0 mass 0.4 GB weniger Spitzenspeicher
 * bei gleichem Text und gleichen Zeiten. Vorläufig — die Messung auf einem
 * 8-GB-Mac (V8) steht aus.
 */
const SMALL_RAM_BYTES = 8 * 1024 ** 3

function readBuildCommit(binaryPath: string): string {
  try {
    const info = readFileSync(join(dirname(dirname(binaryPath)), 'BUILD_INFO'), 'utf-8')
    const match = /^crispasr_commit=([0-9a-f]{8,40})$/m.exec(info)
    if (match) return match[1].slice(0, 12)
  } catch {
    /* fehlt in Tests — dann ein gemeinsamer Ordner */
  }
  return 'unknown'
}

/** Caches früherer crispasr-Versionen entfernen (je ~1.5 MB, nie wieder gelesen). */
function removeStaleMetalCaches(current: string): void {
  const parent = dirname(current)
  try {
    for (const name of readdirSync(parent)) {
      if (name !== basename(current)) rmSync(join(parent, name), { recursive: true, force: true })
    }
  } catch {
    /* Aufräumen ist Nebensache */
  }
}

/** Ein Lauf ohne Ergebnis: verständliche Meldung, ohne stderr-Inhalt. */
function exitMessage(result: SubprocessResult): string {
  if (result.exitSignal === 'SIGKILL') {
    // Eine Gatekeeper-Blockade hat throwIfToolBlocked vorher ausgeschlossen
    return 'Die Spracherkennung wurde vom System beendet, vermutlich wegen zu wenig Arbeitsspeicher.'
  }
  if (result.exitSignal) {
    return `Die Spracherkennung ist abgestürzt (${result.exitSignal}).`
  }
  switch (result.code) {
    case 2:
    case 20:
      return 'Die Spracherkennung konnte die Audiodatei nicht lesen.'
    case 10:
    case 13:
      return 'Das Transkriptions-Modell fehlt oder ist beschädigt. Bitte laden Sie es unter Einstellungen → Modelle neu herunter.'
    default:
      // 1 (unbekannte Option) und 11 (Modell-Download) sind Programmierfehler
      return `Die Spracherkennung ist mit Exit-Code ${result.code} abgebrochen.`
  }
}

export class CrispAsrEngine implements AsrEngine {
  readonly runtime = 'crispasr' as const
  readonly inputSampleRate = DECIMATED_SAMPLE_RATE
  readonly carryFillerPunctuation = true

  /**
   * 4× die Dauer, mindestens 10 min: Modell laden (1.5 GB) plus Metal-
   * Kompilierung beim ersten Start eines neuen Programms (Phase 0: 24.7 s auf
   * einem M5 Pro, auf einem 8-GB-M1 vermutlich deutlich mehr) plus
   * gelegentliche Stockungen von bis zu 22 s beim Metal-Start.
   */
  timeoutMs(durationSec: number): number {
    return Math.max(durationSec * 4 * 1000, 600_000)
  }

  binaryPath(): string {
    if (app.isPackaged) {
      return join(process.resourcesPath, 'crispasr', 'bin', 'crispasr')
    }
    return join(app.getAppPath(), 'resources', 'crispasr', 'bin', 'crispasr')
  }

  missingBinaryMessage(binaryPath: string): string {
    // Entwicklung: scripts/setup-crispasr.sh. Der Pfad landet im Log; die
    // Sitzungskarte zeigt die Meldung ohne Pfad (stripAbsolutePaths)
    return `crispasr nicht gefunden: ${binaryPath}. Bitte prüfen Sie die Installation.`
  }

  async transcribe(request: AsrTranscribeRequest): Promise<TranscriptWord[]> {
    const { modelPath, wavPath, timeoutMs, durationSec, onProgress, signal, liveness } = request
    const binaryPath = this.binaryPath()
    const threadCount = Math.min(8, Math.max(1, cpus().length))
    const stem = join(dirname(wavPath), `${basename(wavPath, extname(wavPath))}.crispasr`)
    const jsonPath = `${stem}.json`
    const args = buildCrispAsrArgs(modelPath, wavPath, stem, threadCount)

    // Eigener Metal-Cache pro Programmstand: sonst schreibt das Programm nach
    // ~/Library/Caches, überlebt die Deinstallation und verdeckt den
    // Kaltstart in jedem Clean-Machine-Test.
    const metalCache = join(getDataDir(), 'cache', 'ggml-metal', readBuildCommit(binaryPath))
    mkdirSync(metalCache, { recursive: true })
    removeStaleMetalCaches(metalCache)

    const env: Record<string, string> = {
      GGML_METAL_PIPELINE_CACHE: metalCache,
      CRISPASR_COHERE_V2_BENCH: '1'
    }
    if (totalmem() <= SMALL_RAM_BYTES) env.CRISPASR_COHERE_V2_BATCH = '1'

    // Bis zum ersten Lebenszeichen schweigt das Programm (Modell, Metal):
    // dort entscheidet das Timeout, nicht der Watchdog.
    liveness?.setStallThresholdMs(timeoutMs + LOAD_STALL_MARGIN_MS)

    let audioDone = 0
    let inferenceStarted = false
    const errorLines: string[] = []

    let result: SubprocessResult
    try {
      result = await runSubprocess({
        bin: binaryPath,
        args,
        nice: 10, // QoS (NFR-23)
        timeoutMs,
        signal,
        env,
        // stdout trägt immer das ganze Transkript (Phase 0) — nie lesen
        stdout: 'ignore',
        onStderrLine: (line) => {
          liveness?.heartbeat()
          const bench = BENCH_LINE.exec(line)
          if (bench) {
            if (!inferenceStarted) {
              inferenceStarted = true
              liveness?.setStallThresholdMs(INFERENCE_STALL_MS)
            }
            audioDone += parseFloat(bench[1])
            if (durationSec > 0) onProgress(Math.min(0.99, audioDone / durationSec))
            return
          }
          if (errorLines.length < 20 && ERROR_LINES.some((re) => re.test(line))) {
            errorLines.push(line.trim().slice(0, 300))
          }
        }
      })
    } catch (error) {
      throw new Error(
        `crispasr konnte nicht gestartet werden: ${error instanceof Error ? error.message : String(error)}`
      )
    }

    // finally löscht die JSON (volles Transkript — Patientendaten) auf jedem Weg
    try {
      if (errorLines.length > 0) {
        console.warn(`[CrispAsrEngine] Fehlerzeilen von crispasr: ${errorLines.join(' | ')}`)
      }
      if (result.aborted) {
        throw new Error('Verarbeitung reagiert nicht mehr')
      }
      if (result.timedOut) {
        throw new Error(`Transkription abgebrochen: Timeout nach ${Math.round(timeoutMs / 1000)}s`)
      }
      if (result.code !== 0) {
        // Von macOS blockiert? Dann die verständliche Meldung (#168)
        await throwIfToolBlocked('asr', result)
        console.warn(
          `[CrispAsrEngine] crispasr beendet: code=${result.code} signal=${result.exitSignal}`
        )
        throw new Error(exitMessage(result))
      }
      if (errorLines.some((l) => FATAL_ON_SUCCESS.test(l))) {
        throw new Error(
          'Die Spracherkennung meldete einen Rechenfehler, vermutlich wegen zu wenig Grafikspeicher.'
        )
      }
      if (!existsSync(jsonPath)) {
        throw new Error('Die Spracherkennung hat kein Ergebnis geschrieben.')
      }

      let raw: unknown
      try {
        raw = JSON.parse(readFileSync(jsonPath, 'utf-8'))
      } catch {
        throw new Error('Das Ergebnis der Spracherkennung konnte nicht gelesen werden.')
      }

      const parsed = parseCrispAsrOutput(raw)
      if (parsed.untimed) {
        const u = parsed.untimed
        console.warn(
          `[CrispAsrEngine] ${u.untimedTokens} Wörter ohne eigene Zeit ` +
            `(${u.untimedChars}/${u.totalChars} Zeichen), Bereiche: ` +
            u.ranges.map((r) => `${r.start.toFixed(2)}–${r.end.toFixed(2)} s`).join(', ')
        )
      }
      onProgress(1)
      return parsed.words
    } catch (error) {
      if (error instanceof CrispAsrOutputError) throw new Error(error.message)
      throw error
    } finally {
      try {
        unlinkSync(jsonPath)
      } catch {
        /* nicht geschrieben oder schon weg */
      }
    }
  }
}
