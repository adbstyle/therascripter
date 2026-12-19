# Transcription Pipeline

## Overview

After a recording is stopped, Therascript runs three sequential ML steps to produce a speaker-attributed transcript: ASR (speech-to-text), diarization (who spoke when), and alignment (merging both). Each step runs as a separate task in the task queue, strictly one at a time to stay within the 8 GB RAM budget.

## Step 1: ASR (Automatic Speech Recognition)

`TranscriptionExecutor` (`src/main/ml/TranscriptionExecutor.ts`) runs the step: it stitches the speech segments, calls the ASR runtime of the active model, removes filler words and maps the timestamps back. The runtime is chosen by the `runtime` field of the model in `src/shared/model-catalog.ts` (`resolveAsrEngine`). There are two:

- `WhisperCppEngine` (`src/main/ml/asr/WhisperCppEngine.ts`) invokes `whisper-cli` (whisper.cpp) on a 48-kHz stitch. Every model in the catalog uses it today.
- `CrispAsrEngine` (`src/main/ml/asr/CrispAsrEngine.ts`) invokes the bundled `crispasr` (CrispASR, backend `cohere_v2`) for Cohere Transcribe 2. Its catalog entry `cohere-transcribe-2` (`asr/cohere-transcribe-2-q5_k-v1.gguf`, the unchanged GGUF of `cstr/cohere-transcribe-2.0-GGUF`) is still `published: false`: the file is on R2 (size and sha256 checked against the uploaded object), but the app neither downloads nor lists it, and no app version uses it.

### crispasr runtime (prepared, not active)

- **16-kHz stitch.** `crispasr` holds the whole input at its own sample rate in memory (48 kHz costs 1.4–1.5 GB per hour extra). The stitch therefore decimates by 3 while copying (`pcm-decimate.ts`: linear-phase FIR, 275 taps, pass band to 7 kHz, about 90 dB from 8 kHz, no time shift). The filter runs across the seams as over one continuous stream; the StitchMap is in seconds and stays valid.
- **Arguments** (`crispasr-args.ts`): absolute model path, `--backend cohere_v2`, `-l de`, `--transcript-mode verbatim`, `-ojf -of <stem>`, `-np`. Never `-m auto`, `--hf-repo` or another `auto` option: the program contains download code.
- **Output** (`crispasr-output.ts`): exactly one `transcription[]` entry; empty text is silence, no entry is an error (unsupported language exits 0). Text from `text`, times from `words[].offsets` (ms). Words without a time get times between their neighbours; more than 2 % untimed characters is an error. Logs never contain transcript text.
- **Success and errors:** exit 0 alone is not enough — no JSON, an empty `transcription[]`, `graph alloc failed` or `compute failed` are errors. Exit 10/13: model missing or damaged, 2/20: audio unreadable, signal: probably out of memory, SIGKILL first goes through `throwIfToolBlocked('asr')`. stdout always carries the transcript and is discarded; the JSON is deleted on every path.
- **Liveness:** `CRISPASR_COHERE_V2_BENCH=1` makes the program write one line per internal chunk; their seconds give the progress. Until the first line (model load, Metal start) the stall threshold sits above the timeout (`max(4 × duration, 10 min)`), after it 180 s.
- **Metal cache:** `GGML_METAL_PIPELINE_CACHE` points to `~/.therascript/cache/ggml-metal/<commit>` instead of `~/Library/Caches`.
- **8-GB Macs:** `CRISPASR_COHERE_V2_BATCH=1` (0.4 GB less peak memory, same text and times). Provisional until measured on an 8-GB Mac.
- **Filler words:** with crispasr the punctuation of a removed filler moves to the previous word, and the word after a removed sentence start is capitalised.
- **Opt-in test:** `THERASCRIPT_CRISPASR_MODEL=<gguf> [THERASCRIPT_CRISPASR_SPEECH_WAV=<48-kHz wav>] npx vitest run src/main/ml/__tests__/crispasr.integration.test.ts` runs the real program (skipped in `npm test` and CI). `scripts/smoke-packaged.sh --asr-model-dir <dir>` (or `--require-asr` for `~/.therascript/models/asr`) adds the check `crispasr e2e`: model size and sha256 against the catalog, then the program without network on a short German recording made at run time with `say -v Anna` (not committed: macOS voices are licensed for personal, non-commercial content only) with the app's arguments, checked by the app's adapter (`scripts/lib/crispasr-smoke.ts`).

### Model

| Property | Value |
|---|---|
| Model | Whisper Large V3 Turbo |
| Quantization | Q5_0 (GGML) |
| File | `ggml-large-v3-turbo-q5_0.bin` |
| Path | `~/.therascript/models/asr/ggml-large-v3-turbo-q5_0.bin` |
| Acceleration | Metal GPU (Apple Silicon) |

### Binary resolution

- **Production**: `<app resources>/bin/whisper-cli`
- **Development**: `<project root>/resources/bin/whisper-cli`

### Invocation

The subprocess is spawned via `nice -n 10` (QoS priority, NFR-23) with these arguments:

| Flag | Purpose |
|---|---|
| `-m <path>` | Path to the GGML model file |
| `-f <path>` | Input audio file (48 kHz 16-bit mono WAV) |
| `-l de` | Language forced to German |
| `-pp` | Print progress to stderr |
| `-ojf` | Output full JSON (word-level timestamps) to `<audioPath>.json` |
| `-t <n>` | Thread count (`min(8, cpu count)`) |

stdout is deliberately ignored (piped to `/dev/null`). whisper.cpp writes its JSON output to a file (`-ojf`), not stdout -- reading stdout would cause a deadlock when the pipe buffer fills.

### Swiss German handling

The `-l de` flag forces Whisper to interpret all input as German. When processing Swiss-German dialect (Schweizerdeutsch), Whisper normalizes the speech to standard German (Hochdeutsch) in the output text. There is no separate Swiss-German language code -- the `de` language constraint is sufficient because the Whisper Large V3 model has been trained on diverse German-language data including dialect speech.

### Output format

whisper.cpp writes a JSON file with the structure:

```json
{
  "transcription": [
    {
      "timestamps": { "from": "00:00:00,000", "to": "00:00:05,000" },
      "offsets": { "from": 0, "to": 5000 },
      "text": " Guten Tag, bitte nehmen Sie Platz.",
      "tokens": [
        { "text": " Guten", "id": 42, "p": 0.98, "offsets": { "from": 0, "to": 800 } },
        { "text": " Tag", "id": 43, "p": 0.95, "offsets": { "from": 800, "to": 1200 } }
      ]
    }
  ]
}
```

### Post-processing pipeline

After parsing the JSON, the output goes through four processing steps:

1. **Filter special tokens** (`token-processing.ts`) -- Removes whisper internal control tokens matching the pattern `[_..._]` (e.g., `[_BEG_]`, `[_TT_500]`, `[_EOT_]`, `[_SOT_]`, `[_NOSPEECH_]`).
2. **Merge BPE sub-tokens** (`token-processing.ts`) -- Whisper uses BPE tokenization where tokens starting with a space begin a new word and tokens without a leading space continue the previous word. This step reassembles sub-tokens into complete words with correct start/end timestamps (offsets converted from milliseconds to seconds).
3. **Remove filler words** (`filler-removal.ts`) -- Strips hesitation fillers: `äh`, `ähm`, `ah`, `ahm`, `uh`, `uhm`, `hm`, `hmm`, `mhm`, `mh` (and case variants). Per Decision #33, only pure filler sounds are removed; real filler words like "also" or "quasi" are kept.
4. **Rebuild segments** (`filler-removal.ts`) -- Groups the cleaned words into sentence-level segments, splitting on `.`, `!`, or `?` punctuation.

### Saved output

The result is written as a `TranscriptData` JSON file at `~/.therascript/transcripts/<sessionId>.json`:

```typescript
interface TranscriptData {
  words: { text: string; start: number; end: number }[]
  segments: { text: string; start: number; end: number }[]
  metadata: { model: string; language: string; duration: number }
}
```

## Step 2: Diarization (Speaker Identification)

`PyannoteSidecar` (`src/main/ml/PyannoteSidecar.ts`) runs the pyannote.audio pipeline via a Python sidecar process.

### Model

| Property | Value |
|---|---|
| Model | pyannote speaker-diarization-community-1 |
| Path | `~/.therascript/models/diarization/` |

### Python resolution

The sidecar binary is resolved by `resolvePythonSidecar()` (`src/main/ml/resolve-python.ts`) in this order:

1. **Production**: `<app resources>/ml_sidecar/standalone/bin/python3` running `<app resources>/ml_sidecar/diarize.py`
2. **Dev (venv)**: `python_sidecar/venv/bin/python3` running `python_sidecar/diarize.py`
3. **Dev (standalone)**: `python_sidecar/standalone/bin/python3` running `python_sidecar/diarize.py`

### Invocation

Spawned via `nice -n 10` with these arguments:

| Flag | Purpose |
|---|---|
| `--audio <path>` | Input WAV audio file |
| `--model-dir <path>` | Directory containing diarization model files |
| `--min-speakers 1` | Minimum expected speakers |
| `--max-speakers 4` | Maximum expected speakers |

Environment variables `OMP_NUM_THREADS=4` and `MKL_NUM_THREADS=4` are set to prevent PyTorch from consuming all CPU cores.

### Output format

The Python script writes RTTM (Rich Transcription Time Marked) data to stdout:

```
SPEAKER audio 1 0.500 3.200 <NA> <NA> SPEAKER_00 <NA> <NA>
SPEAKER audio 1 3.700 5.100 <NA> <NA> SPEAKER_01 <NA> <NA>
SPEAKER audio 1 8.800 2.400 <NA> <NA> SPEAKER_00 <NA> <NA>
```

Each line describes one speaker segment: start time (seconds), duration (seconds), and speaker label.

### Post-processing

1. **Parse RTTM** -- Each line is parsed into `SpeakerSegment` objects with `label`, `start`, and `end` (start + duration) fields.
2. **Sort by start time** -- Segments are ordered chronologically.
3. **Filter short segments** -- Segments shorter than 0.5 seconds are discarded as segmentation noise. The Python-side collar merge (0.5s in `diarize.py`) handles same-speaker gap filling.

### Saved output

Written as a `DiarizationData` JSON file at `~/.therascript/diarization/<sessionId>.json`:

```typescript
interface DiarizationData {
  speakers: { label: string; start: number; end: number }[]
  speakerCount: number
  metadata: { model: string; duration: number }
}
```

## Step 3: Alignment (Speaker Attribution)

`AlignmentService` (`src/main/ml/AlignmentService.ts`) merges the transcript words with the speaker segments. This is a pure TypeScript computation -- no external process is spawned.

### Speaker label mapping

Raw pyannote labels (`SPEAKER_00`, `SPEAKER_01`, ...) are mapped to human-readable labels (`Person A`, `Person B`, ...) ordered by first appearance in the recording. Up to 8 speakers are supported (A through H).

### Word-to-speaker alignment

For each word in the transcript, the algorithm finds the speaker segment with the greatest temporal overlap:

1. **Overlap-based assignment** -- For each word, calculate the overlap duration with every speaker segment. The segment with the greatest overlap wins.
2. **Nearest-segment fallback** -- If a word falls entirely in a gap between segments (zero overlap with all segments), it is assigned to the nearest segment by boundary distance.

### Sentence boundary correction

After initial alignment, a sentence-aware correction pass fixes misattributions caused by pyannote segment boundaries being 0.5--1.5 seconds off from actual speaker transitions:

- When a speaker change occurs mid-sentence, the algorithm looks back up to 5 words for a sentence boundary (`.`, `!`, `?`).
- If found, all words between the sentence boundary and the speaker change are reassigned to the new speaker.
- Safety checks prevent false corrections: all intermediate words must have had the same speaker, and the new speaker must persist for at least 2 consecutive words.

### Segment reconstruction

Words are grouped into segments based on speaker changes:

- **Multi-speaker** (2+ speakers detected): Each continuous run of words from the same speaker becomes one segment with a `speaker` field (e.g., `"Person A"`).
- **Single speaker** (0--1 speakers detected): Speaker labels are stripped entirely. Segments are split on sentence-ending punctuation instead.

### Saved output

The aligned result overwrites the original transcript file (`~/.therascript/transcripts/<sessionId>.json`), now including speaker information:

```typescript
interface TranscriptData {
  words: { text: string; start: number; end: number; speaker?: string }[]
  segments: { text: string; start: number; end: number; speaker?: string }[]
  metadata: { model: string; language: string; duration: number; diarization?: string }
}
```

## Queue Pause During Recording

While an audio recording is active, `TaskQueueService` starts no new tasks (`setRecordingPause(true)`, called from the `recording:start` handler). The pause guard sits in `processNext()`, i.e. between pipeline steps — a task that is already running finishes normally, but the next step waits. This keeps CPU/GPU load (and fan noise) out of the therapy session; sessions enqueued in the meantime (e.g. PDF imports) simply stay in `queued`/"Wartet".

Every stop path resumes the queue: manual stop, the 2-hour auto-stop, and tray stop all funnel through `stopRecordingInternal()`, which calls `setRecordingPause(false)` before enqueueing the recording's own pipeline. The pause flag is in-memory only, so an app restart after a crash always starts unpaused; `recoverOrphanedSessions()` ignores paused-waiting sessions because their pending task rows still exist.

## Error Handling

### Timeouts

Both ASR and diarization use a dynamic timeout based on audio duration:

| Step | Formula | Minimum |
|---|---|---|
| ASR (whisper) | 4x estimated audio duration | 60 seconds |
| Diarization (pyannote) | 4x estimated audio duration | 120 seconds |

Audio duration is estimated from the WAV file size: `(fileSize - 44) / (48000 * 2)` (48 kHz, 16-bit mono). On timeout, the process receives `SIGTERM`.

### Failure modes

| Failure | Behavior |
|---|---|
| Binary not found (whisper-cli or Python) | Task fails with descriptive error naming the missing binary and setup script |
| Model file missing | Task fails with error indicating the expected model path |
| Audio file missing | Task fails before spawning the subprocess |
| Process exits with non-zero code | Error lines from stderr are extracted (filtered for "error"/"failed" keywords) and included in the error message |
| JSON output not produced (whisper) | Task fails with "whisper-cli hat keine JSON-Ausgabe erzeugt" |
| Transcript has no words (alignment) | Task fails with "Transkript enthaelt keine Woerter" |
| Missing transcript or diarization file (alignment) | Task fails with descriptive error before alignment begins |
| ENOENT on pyannote spawn | Dev: suggests installing Python 3.10+; Production: reports binary not executable |

### Alignment step

The alignment step is purely computational and does not spawn external processes, so it has no timeout. It fails only if the prerequisite transcript or diarization files are missing or the transcript contains zero words.

## Progress Reporting

Each step reports progress back to the UI via the `onProgress` callback:

### ASR progress

whisper.cpp emits progress lines to stderr in the format `whisper_print_progress_callback: progress = 42%`. The regex `/progress\s*=\s*(\d+)%/` extracts the percentage, which is divided by 100 and passed to `onProgress`.

### Diarization progress

The Python sidecar emits progress lines to stderr in the format `[PROGRESS] 42`. The regex `/\[PROGRESS\]\s*(\d+)/` extracts the value, divided by 100 and forwarded to `onProgress`.

### Alignment progress

Progress is reported at fixed checkpoints: 10% (data loaded), 20% (files parsed), 60% (words aligned), 90% (segments rebuilt), 100% (file written).

## Source Files

| File | Role |
|---|---|
| `src/main/ml/TranscriptionExecutor.ts` | ASR executor: stitching, runtime call, filler removal, timestamp remap |
| `src/main/ml/asr/AsrEngine.ts` | Interface of an ASR runtime (`transcribe` → words on the stitched timeline) |
| `src/main/ml/asr/WhisperCppEngine.ts` | whisper.cpp runtime: spawns whisper-cli, parses JSON output |
| `src/main/ml/asr/CrispAsrEngine.ts` | crispasr runtime (Cohere Transcribe 2): spawns crispasr, checks success, progress from BENCH lines |
| `src/main/ml/asr/crispasr-args.ts` | crispasr argument list (never a download option) |
| `src/main/ml/asr/crispasr-output.ts` | Zod schema and adapter for `crispasr -ojf` |
| `src/main/services/pcm-decimate.ts` | 48 → 16 kHz decimation for the crispasr stitch |
| `src/main/ml/asr/resolve-engine.ts` | Maps the catalog field `runtime` to an `AsrEngine`; throws for a runtime the app does not bundle |
| `src/main/ml/PyannoteSidecar.ts` | Diarization executor: spawns Python sidecar, parses RTTM |
| `src/main/ml/AlignmentService.ts` | Alignment executor: merges words + speakers, sentence correction |
| `src/main/ml/token-processing.ts` | Whisper token filtering and BPE sub-token merging |
| `src/main/ml/filler-removal.ts` | Filler word removal and segment rebuilding |
| `src/main/ml/resolve-python.ts` | Python sidecar binary resolution (dev vs. production) |
| `src/shared/types/Transcript.ts` | TranscriptData, TranscriptWord, TranscriptSegment types |
| `src/shared/types/Diarization.ts` | DiarizationData, SpeakerSegment types |
