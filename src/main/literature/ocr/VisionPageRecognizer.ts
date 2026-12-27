import { OCR_PAGE_TIMEOUT_MS } from '../../ml/ocr-limits'
import { throwIfToolBlocked } from '../../services/ToolHealthService'
import { runSubprocess, type SubprocessResult } from '../../utils/subprocess'
import { LiteratureStepError, type PartRecognizer } from '../readers/types'
import { parseOcrOutput } from './ocrOutput'
import { recognizedText } from './pageText'

export interface VisionPageRecognizerDeps {
  /** null: the program is missing. */
  binaryPath(): string | null
  /** macOS blocks the program (#168). */
  isBlocked(): boolean
  run?: typeof runSubprocess
}

/**
 * Recognises one PDF page with `vision-ocr --layout` (#285). Neither stdout,
 * which is the text of the page, nor stderr, which may name the file, goes into
 * an error or a log.
 */
export class VisionPageRecognizer implements PartRecognizer {
  constructor(private deps: VisionPageRecognizerDeps) {}

  async available(): Promise<boolean> {
    return this.deps.binaryPath() !== null && !this.deps.isBlocked()
  }

  async recognize(
    path: string,
    ord: number,
    signal: AbortSignal
  ): Promise<{ text: string; blank: boolean }> {
    const bin = this.deps.binaryPath()
    if (bin === null) throw new LiteratureStepError('ocr-failed')

    let result: SubprocessResult
    try {
      result = await (this.deps.run ?? runSubprocess)({
        bin,
        args: ['--pdf', path, '--page', String(ord + 1), '--layout'],
        nice: 10,
        timeoutMs: OCR_PAGE_TIMEOUT_MS,
        killGraceMs: 1000,
        signal
      })
    } catch {
      // The error of a failed start carries the arguments, and so the path
      throw new LiteratureStepError('ocr-failed')
    }
    signal.throwIfAborted()
    if (result.timedOut) throw new LiteratureStepError('ocr-timeout')
    if (result.code !== 0) {
      await throwIfToolBlocked('ocr', result)
      throw new LiteratureStepError('ocr-failed')
    }
    return recognizedText(parseOcrOutput(result.stdout))
  }
}
