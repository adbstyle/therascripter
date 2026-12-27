// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { BLANK_INK_MAX, recognizedText } from '../pageText'
import type { OcrLine, OcrPage } from '../readingOrder'

function line(text: string, x0: number, y0: number, x1: number, width = 2000): OcrLine {
  const [left, right] = [x0 / width, x1 / width]
  const [top, bottom] = [1 - y0 / 3000, 1 - (y0 + 40) / 3000]
  return { text, quad: [left, top, right, top, right, bottom, left, bottom], words: [] }
}

const page = (lines: OcrLine[], { ink = 0.2, width = 2000 } = {}): OcrPage => ({
  width,
  height: 3000,
  ink,
  lines
})

describe('recognizedText', () => {
  it('joins lines into a paragraph and takes hyphens out', () => {
    const lines = [
      line('The first line of a para-', 200, 300, 1800),
      line('graph goes on here', 200, 360, 1800)
    ]
    expect(recognizedText(page(lines)).text).toBe('The first line of a paragraph goes on here')
  })

  it('leaves the page number of each half out', () => {
    const half = (offset: number, name: string, number: string) => [
      ...Array.from({ length: 4 }, (_, i) =>
        line(`${name} ${i}`, offset + 200, 300 + 60 * i, offset + 1800, 4000)
      ),
      line(number, offset + 950, 2800, offset + 1050, 4000)
    ]
    const result = recognizedText(
      page([...half(0, 'left', '12'), ...half(2000, 'right', '13')], { width: 4000 })
    )
    expect(result.text).not.toMatch(/1[23]/)
    expect(result.text).toContain('left 3')
    expect(result.text).toContain('right 0')
  })

  it('joins the pieces of a line that was split without a column', () => {
    const joined: OcrLine = {
      ...line('wide gap', 200, 300, 900),
      words: [
        [0.1, 0.2],
        [0.35, 0.45]
      ]
    }
    expect(recognizedText(page([joined])).text).toBe('wide gap')
  })

  it('calls a page blank only without text and with hardly any ink', () => {
    expect(recognizedText(page([], { ink: 0 }))).toEqual({ text: '', blank: true })
    expect(recognizedText(page([], { ink: BLANK_INK_MAX }))).toEqual({ text: '', blank: false })
    expect(recognizedText(page([line('7', 950, 2800, 1000)], { ink: 0.0002 }))).toEqual({
      text: '',
      blank: true
    })
    expect(recognizedText(page([line('For R.', 800, 900, 1100)], { ink: 0.0002 })).blank).toBe(
      false
    )
  })

  it('never loses text to the page number rule or the paragraph rules', () => {
    const lines = Array.from({ length: 30 }, (_, i) =>
      line(`word${i}`, 200 + (i % 3) * 30, 300 + 60 * i, 900)
    )
    const { text } = recognizedText(page(lines))
    expect(text.split(/\s+/)).toEqual(lines.map((l) => l.text))
  })
})
