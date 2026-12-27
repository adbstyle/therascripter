// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { parseOcrOutput } from '../ocrOutput'
import { LiteratureStepError } from '../../readers/types'

const valid = {
  layout: 1,
  pageNumber: 3,
  width: 4960,
  height: 3508,
  ink: 0.21,
  lines: [
    {
      text: 'Some words',
      confidence: 1,
      quad: [-0.01, 0.9, 1.2, 0.9, 1.2, 0.8, -0.01, 0.8],
      words: [
        [0, 0.4],
        [0.5, 1.01]
      ]
    }
  ]
}

describe('parseOcrOutput', () => {
  it('reads the output and clamps coordinates to the page', () => {
    const page = parseOcrOutput(JSON.stringify(valid))
    expect(page).toMatchObject({ width: 4960, height: 3508, ink: 0.21 })
    expect(page.lines[0].quad).toEqual([0, 0.9, 1, 0.9, 1, 0.8, 0, 0.8])
    expect(page.lines[0].words[1]).toEqual([0.5, 1])
  })

  it.each([
    ['garbage', 'warning: Secret text'],
    ['the old output', JSON.stringify({ text: 'Secret text', confidence: 1 })],
    ['a short quad', JSON.stringify({ ...valid, lines: [{ ...valid.lines[0], quad: [0, 1] }] })],
    ['a missing number', JSON.stringify({ ...valid, width: null })],
    ['too many lines', JSON.stringify({ ...valid, lines: Array(20_001).fill(valid.lines[0]) })]
  ])('rejects %s with a code only', (_name, stdout) => {
    let caught: unknown
    try {
      parseOcrOutput(stdout)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(LiteratureStepError)
    expect((caught as LiteratureStepError).message).toBe('ocr-output')
  })
})
