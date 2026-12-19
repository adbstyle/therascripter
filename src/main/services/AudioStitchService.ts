import { existsSync, mkdirSync } from 'fs'
import { open, stat } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'
import type { SpeakerSegment, StitchMap, StitchSegment } from '../../shared/types'
import { createWavHeader } from './AudioFileService'
import { DECIMATED_SAMPLE_RATE, Decimator3, decimatedLength } from './pcm-decimate'

export const DEFAULT_PADDING_SEC = 0.2

const SAMPLE_RATE = 48000
const BYTES_PER_SAMPLE = 2 // 16-bit mono
const WAV_HEADER_SIZE = 44

// Little-endian wie die WAV-Datei; Apple Silicon ist little-endian, die
// Int16-Sicht hat also schon die richtige Byte-Reihenfolge.
function int16ToBuffer(samples: Int16Array): Buffer {
  return Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)
}

export interface StitchedAudio {
  wavPath: string
  stitchMap: StitchMap
}

/**
 * Abtastrate der gestitchten Datei. 48000 = Bytes der Aufnahme unverändert
 * (whisper-cli). 16000 = über einen Tiefpass um 3 dezimiert (crispasr: das
 * Programm hielte sonst die ganze Datei in 48 kHz im Speicher, siehe
 * pcm-decimate.ts). Die StitchMap rechnet in Sekunden und gilt für beide.
 */
export type StitchSampleRate = 48000 | typeof DECIMATED_SAMPLE_RATE

/**
 * Pure: compute the stitch-map from speech segments.
 * - Pads each segment by ±paddingSec, clipped to [0, originalDuration].
 * - Sorts by start, merges overlapping padded ranges.
 * - Computes cumulative `stitchedStart` for each merged segment.
 */
export function computeStitchMap(
  speech: SpeakerSegment[],
  paddingSec: number,
  originalDurationSec: number
): StitchMap {
  if (speech.length === 0) {
    return {
      segments: [],
      paddingSec,
      stitchedDurationSec: 0,
      originalDurationSec
    }
  }

  // 1. Pad + clamp + sort
  const padded = speech
    .map((s) => ({
      start: Math.max(0, s.start - paddingSec),
      end: Math.min(originalDurationSec, s.end + paddingSec)
    }))
    .filter((s) => s.end > s.start)
    .sort((a, b) => a.start - b.start)

  // 2. Merge overlapping
  const merged: { start: number; end: number }[] = []
  for (const seg of padded) {
    const last = merged[merged.length - 1]
    if (last && seg.start <= last.end) {
      last.end = Math.max(last.end, seg.end)
    } else {
      merged.push({ ...seg })
    }
  }

  // 3. Build StitchSegment[]
  const segments: StitchSegment[] = []
  let cumulative = 0
  for (const m of merged) {
    const duration = m.end - m.start
    segments.push({
      originalStart: m.start,
      originalEnd: m.end,
      stitchedStart: cumulative,
      duration
    })
    cumulative += duration
  }

  return {
    segments,
    paddingSec,
    stitchedDurationSec: cumulative,
    originalDurationSec
  }
}

/**
 * Concatenate the PCM byte ranges described by `stitchMap` into a new WAV.
 *
 * Ersetzt den früheren ffmpeg-Subprozess (ein -ss/-to/-i-Triplet pro Segment
 * + N-Input-concat-Filtergraph): bei hunderten Segmenten hielt ffmpeg
 * hunderte Demuxer/Decoder offen (EMFILE-Risiko) — für das, was bei
 * garantiert 48 kHz/16-bit/mono PCM (siehe PyannoteSidecar/TranscriptionExecutor-
 * Asserts) reine Byte-Arithmetik ist: Sample-Offset = round(t · 48000),
 * Byte-Offset = 44 + Offset · 2. Entfernt zugleich das 48-MB-ffmpeg-Binary
 * aus dem Bundle.
 *
 * Async + chunked (1 MiB), damit der Main-Process-Event-Loop während des
 * Kopierens nicht blockiert. Kooperative Abort-Checks pro Chunk.
 */
export async function stitchPcmSegments(
  audioPath: string,
  stitchMap: StitchMap,
  outputPath: string,
  signal?: AbortSignal,
  outputSampleRate: StitchSampleRate = 48000
): Promise<void> {
  if (signal?.aborted) {
    throw new Error('Stitching abgebrochen')
  }

  const CHUNK_SIZE = 1024 * 1024

  const srcStat = await stat(audioPath)
  const srcSize = srcStat.size

  const decimate = outputSampleRate !== SAMPLE_RATE
  // Byte-Ranges berechnen: round() auf Sample-Ebene hält die Offsets
  // automatisch frame-aligned (2 Bytes pro Sample, mono).
  const ranges = stitchMap.segments.map((seg) => {
    const startByte =
      WAV_HEADER_SIZE + Math.round(seg.originalStart * SAMPLE_RATE) * BYTES_PER_SAMPLE
    const endByte = WAV_HEADER_SIZE + Math.round(seg.originalEnd * SAMPLE_RATE) * BYTES_PER_SAMPLE
    const clampedStart = Math.min(Math.max(WAV_HEADER_SIZE, startByte), srcSize)
    const rawEnd = Math.min(Math.max(clampedStart, endByte), srcSize)
    // Beim Dezimieren auf ganze Proben abrunden: eine abgeschnittene Aufnahme
    // mit ungerader Länge darf kein halbes Sample in den Filter bringen. Der
    // 48-kHz-Weg (whisper) kopiert wie bisher Byte für Byte.
    const clampedEnd = decimate
      ? clampedStart + Math.floor((rawEnd - clampedStart) / BYTES_PER_SAMPLE) * BYTES_PER_SAMPLE
      : rawEnd
    return { start: clampedStart, end: clampedEnd }
  })
  const totalBytes = ranges.reduce((sum, r) => sum + (r.end - r.start), 0)
  // Ein Decimator über alle Abschnitte: die gestitchte Datei ist EIN Strom,
  // das Filter läuft über die Nahtstellen wie bei einer 48-kHz-Datei, die
  // nachträglich umgerechnet würde.
  const decimator = decimate ? new Decimator3() : null
  const outBytes = decimate
    ? decimatedLength(totalBytes / BYTES_PER_SAMPLE) * BYTES_PER_SAMPLE
    : totalBytes

  const src = await open(audioPath, 'r')
  try {
    const out = await open(outputPath, 'w')
    try {
      await out.write(createWavHeader(outBytes, outputSampleRate))
      // Eigener ArrayBuffer: Offset 0, damit die Int16-Sicht ausgerichtet ist
      const buf = Buffer.from(new ArrayBuffer(CHUNK_SIZE))
      const writeChunk = async (bytes: number): Promise<void> => {
        if (!decimator) {
          await out.write(buf, 0, bytes)
          return
        }
        const samples = new Int16Array(buf.buffer, buf.byteOffset, bytes / BYTES_PER_SAMPLE)
        const decimated = decimator.push(samples)
        if (decimated.length > 0) await out.write(int16ToBuffer(decimated))
      }
      for (const range of ranges) {
        let pos = range.start
        while (pos < range.end) {
          if (signal?.aborted) {
            throw new Error('Stitching abgebrochen')
          }
          const toRead = Math.min(CHUNK_SIZE, range.end - pos)
          const { bytesRead } = await src.read(buf, 0, toRead, pos)
          if (bytesRead <= 0) break
          // Beim Dezimieren gerade Byte-Zahl: ein kurzer Lesevorgang endet
          // sonst mitten im Sample
          const whole = decimate ? bytesRead - (bytesRead % BYTES_PER_SAMPLE) : bytesRead
          if (whole === 0) break
          await writeChunk(whole)
          pos += whole
        }
      }
      if (decimator) {
        const tail = decimator.flush()
        if (tail.length > 0) await out.write(int16ToBuffer(tail))
      }
    } finally {
      await out.close()
    }
  } finally {
    await src.close()
  }
}

/**
 * Stitch speech segments of `audioPath` into a single WAV via direct PCM
 * byte-range concatenation. Returns the stitched WAV path + stitch map for
 * timestamp remapping. Caller owns the file (must clean up).
 *
 * Precondition: `speech` must contain at least one segment. Callers MUST
 * short-circuit on empty speech before invoking this — whisper-cli crashes
 * on a 0-sample WAV.
 */
export async function stitchSpeechSegments(
  audioPath: string,
  speech: SpeakerSegment[],
  originalDurationSec: number,
  signal?: AbortSignal,
  outputDir?: string,
  outputSampleRate: StitchSampleRate = 48000
): Promise<StitchedAudio> {
  if (speech.length === 0) {
    throw new Error(
      'stitchSpeechSegments called with empty speech array — caller must short-circuit'
    )
  }

  const stitchMap = computeStitchMap(speech, DEFAULT_PADDING_SEC, originalDurationSec)

  const dir = outputDir ?? join(tmpdir(), 'therascript-stitch')
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })

  const wavPath = join(dir, `stitched-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.wav`)

  await stitchPcmSegments(audioPath, stitchMap, wavPath, signal, outputSampleRate)

  return { wavPath, stitchMap }
}
