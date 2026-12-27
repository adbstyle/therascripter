import { z } from 'zod'
import { LiteratureStepError } from '../readers/types'
import type { OcrPage } from './readingOrder'

const MAX_LINES = 20_000

/** 0–1; the recogniser may report boxes slightly outside the page. */
const coordinate = z
  .number()
  .finite()
  .transform((value) => Math.min(1, Math.max(0, value)))

const layoutSchema = z.object({
  layout: z.literal(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  ink: coordinate,
  lines: z
    .array(
      z.object({
        text: z.string(),
        quad: z.array(coordinate).length(8),
        words: z.array(z.tuple([coordinate, coordinate]))
      })
    )
    .max(MAX_LINES)
})

/**
 * Reads what `vision-ocr --layout` prints. The error carries a code only: the
 * output is the text of the page.
 */
export function parseOcrOutput(stdout: string): OcrPage {
  let json: unknown
  try {
    json = JSON.parse(stdout)
  } catch {
    throw new LiteratureStepError('ocr-output')
  }
  const result = layoutSchema.safeParse(json)
  if (!result.success) throw new LiteratureStepError('ocr-output')
  const { width, height, ink, lines } = result.data
  return { width, height, ink, lines }
}
