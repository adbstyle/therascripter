// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { safeLiteratureFileName } from '../literatureFiles'

describe('safeLiteratureFileName', () => {
  it.each([
    ['/a/b/Buch.PDF', 'Buch.pdf'],
    ['../../..', 'Dokument.pdf'],
    ['/a/..hidden.pdf', 'hidden.pdf'],
    ['a\\b:c\u0007d.pdf', 'abcd.pdf'],
    ['Artikel.v2', 'Artikel.v2.pdf'],
    ['Na\u0308he.pdf', 'N\u00e4he.pdf'],
    ['.pdf', 'pdf.pdf']
  ])('%j becomes %j', (original, expected) => {
    expect(safeLiteratureFileName(original, 'pdf')).toBe(expected)
  })

  it('cuts long names by characters and bytes without splitting an emoji', () => {
    expect(safeLiteratureFileName(`${'a'.repeat(300)}.pdf`, 'pdf')).toBe(`${'a'.repeat(120)}.pdf`)
    const emoji = safeLiteratureFileName(`a${'😀'.repeat(100)}.epub`, 'epub')
    expect(Buffer.byteLength(emoji)).toBeLessThanOrEqual(240)
    expect(emoji).toBe(`a${'😀'.repeat(58)}.epub`)
    expect(Buffer.byteLength(safeLiteratureFileName('€'.repeat(120), 'pdf'))).toBeLessThanOrEqual(
      240
    )
  })
})
