// @vitest-environment node
/**
 * The real vision-ocr program. Runs only on macOS and only when it has been built
 * (scripts/setup-vision-ocr.sh); CI builds it before the tests. Covers the
 * `--layout` call, which nothing else compiles or runs against Apple Vision.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { runSubprocess } from '../../utils/subprocess'
import { parseOcrOutput } from '../../literature/ocr/ocrOutput'
import { recognizedText } from '../../literature/ocr/pageText'
import type { OcrPage } from '../../literature/ocr/readingOrder'
import { makePdf } from '../../literature/__tests__/pdfFixtures'
import { OCR_PAGE_TIMEOUT_MS } from '../ocr-limits'

const BINARY = join(process.cwd(), 'resources', 'bin', 'vision-ocr')
const REPORT = join(process.cwd(), 'tests', 'fixtures', 'release-check', 'bericht.pdf')
const enabled = process.platform === 'darwin' && existsSync(BINARY)
/** The first call of Vision in an account without its cache takes up to 35 s. */
const TIMEOUT = OCR_PAGE_TIMEOUT_MS + 10_000

describe.skipIf(!enabled)('vision-ocr --layout (real program)', () => {
  let dir: string

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'vision-ocr-it-'))
  })

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  async function layout(path: string, page = 1): Promise<OcrPage> {
    const result = await runSubprocess({
      bin: BINARY,
      args: ['--pdf', path, '--page', String(page), '--layout'],
      timeoutMs: OCR_PAGE_TIMEOUT_MS
    })
    expect(result.code, result.stderr).toBe(0)
    return parseOcrOutput(result.stdout)
  }

  function pdf(name: string, data: Buffer): string {
    const path = join(dir, name)
    writeFileSync(path, data)
    return path
  }

  it(
    'reports lines with boxes and words',
    async () => {
      const page = await layout(REPORT, 2)
      expect(page.lines.length).toBeGreaterThan(0)
      expect(page.lines.some((line) => line.words.length > 1)).toBe(true)
      expect(page.ink).toBeGreaterThan(0)
      expect(recognizedText(page).text).not.toBe('')
    },
    TIMEOUT
  )

  it(
    'finds nothing on a blank page',
    async () => {
      const page = await layout(pdf('blank.pdf', makePdf([[]])))
      expect(recognizedText(page)).toEqual({ text: '', blank: true })
    },
    TIMEOUT
  )

  it(
    'turns a rotated page upright',
    async () => {
      const lines = [
        { text: 'Sleep and memory in adults', x: 100, y: 72, size: 24, vertical: true },
        { text: 'A second line of the same page', x: 140, y: 72, size: 24, vertical: true }
      ]
      const page = await layout(pdf('turned.pdf', makePdf([lines], { rotate: 90 })))
      expect(page.width).toBeGreaterThan(page.height)
      const { text } = recognizedText(page)
      expect(text).toContain('Sleep and memory')
      expect(text.indexOf('Sleep')).toBeLessThan(text.indexOf('second'))
    },
    TIMEOUT
  )

  it(
    'renders a huge page with at most 5000 pixels on the long side',
    async () => {
      const lines = [{ text: 'A very large page', x: 200, y: 3200, size: 96 }]
      const page = await layout(pdf('huge.pdf', makePdf([lines], { size: [2480, 3508] })))
      expect(Math.max(page.width, page.height)).toBeLessThanOrEqual(5000)
      expect(Math.max(page.width, page.height)).toBeGreaterThan(4900)
      expect(recognizedText(page).text).toContain('large page')
    },
    TIMEOUT
  )

  it(
    'leaves the call without the flag as it was',
    async () => {
      const result = await runSubprocess({
        bin: BINARY,
        args: ['--pdf', REPORT, '--page', '2'],
        timeoutMs: OCR_PAGE_TIMEOUT_MS
      })
      expect(result.code, result.stderr).toBe(0)
      expect(Object.keys(JSON.parse(result.stdout)).sort()).toEqual([
        'confidence',
        'language',
        'pageNumber',
        'text'
      ])
    },
    TIMEOUT
  )
})
