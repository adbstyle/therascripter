import { existsSync, readFileSync } from 'fs'
import type { Task, TranscriptData } from '../../shared/types'
import type { ExecutorRuntime, TaskExecutor } from '../services/task-executors'
import { SessionService } from '../services/SessionService'
import { BlocklistRepository } from '../db/repositories/BlocklistRepository'
import { getDatabase } from '../db/connection'
import { detectEntities } from './detectEntities'
import { resolveCoreferences } from './coreference-resolver'
import { buildEntityMap } from './entity-map-builder'
import { buildTipTapDocument } from './tiptap-builder'
import { countWords } from '../../shared/utils/countWords'
import { countPlaceholderChips } from '../../shared/utils/countPlaceholderChips'
import { writeFileAtomic } from '../utils/file-ops'

export class AnonymizationService implements TaskExecutor {
  async execute(
    task: Task,
    onProgress: (progress: number) => void,
    signal?: AbortSignal,
    runtime?: ExecutorRuntime
  ): Promise<void> {
    const db = getDatabase()
    const sessionService = new SessionService(db)
    const session = sessionService.getSession(task.sessionId)

    const transcriptSource = session?.alignedTranscriptPath ?? session?.transcriptPath
    if (!transcriptSource) {
      throw new Error(`Session ${task.sessionId} hat keinen Transkript-Pfad`)
    }
    if (!existsSync(transcriptSource)) {
      throw new Error(`Transkript nicht gefunden: ${transcriptSource}`)
    }

    onProgress(0.02)

    // 1. Load transcript (prefer aligned version with speaker labels)
    const transcript = JSON.parse(readFileSync(transcriptSource, 'utf-8')) as TranscriptData

    if (!transcript.segments || transcript.segments.length === 0) {
      // Audio-only graceful path (ADR-007 / Issue #78): empty transcripts from
      // recordings without speech reach 'review' with an empty editor.
      // For PDFs, an empty transcript indicates a failed extraction (corrupt/
      // unreadable file) — surface as 'error' so the user knows to re-import,
      // matching the pre-inversion behaviour.
      if (session?.type !== 'audio') {
        throw new Error('Transkript enthält keine Segmente für die Pseudonymisierung')
      }
      const emptyDoc = { type: 'doc', content: [{ type: 'paragraph' }] }
      const anonymizedPath = sessionService.generateAnonymizedPath(task.sessionId)
      writeFileAtomic(anonymizedPath, JSON.stringify(emptyDoc))
      sessionService.updateSession(task.sessionId, {
        anonymizedPath,
        entityMap: {},
        wordCount: 0,
        anonymizationCount: 0
      })
      onProgress(1)
      return
    }

    // 2.-5. NER, Regex, Sperrliste, Zusammenführen (0.05 → 0.70)
    const merged = await detectEntities({
      transcriptPath: transcriptSource,
      segments: transcript.segments,
      loadBlocklist: () => new BlocklistRepository(db).findAll(),
      onProgress,
      signal,
      onHeartbeat: () => runtime?.heartbeat()
    })

    // 6. Resolve coreferences (PERSON entities)
    const resolved = resolveCoreferences(merged)

    onProgress(0.75)

    // 7. Build EntityMap
    const entityMap = buildEntityMap(resolved)

    onProgress(0.8)

    // 8. Determine speaker count for TipTap document
    const uniqueSpeakers = new Set(transcript.segments.map((s) => s.speaker).filter(Boolean))
    const speakerCount = uniqueSpeakers.size

    // 9. Build TipTap document
    const tiptapDoc = buildTipTapDocument(transcript.segments, entityMap, resolved, speakerCount)

    onProgress(0.9)

    // 10. Save results
    const anonymizedPath = sessionService.generateAnonymizedPath(task.sessionId)
    writeFileAtomic(anonymizedPath, JSON.stringify(tiptapDoc))

    const wordCount = countWords(tiptapDoc)
    const anonymizationCount = countPlaceholderChips(tiptapDoc)

    sessionService.updateSession(task.sessionId, {
      anonymizedPath,
      entityMap,
      wordCount,
      anonymizationCount
    })

    onProgress(1)
  }
}
