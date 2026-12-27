import { describe, it, expect } from 'vitest'
import { pdfMetadata, type PdfRawMetadata } from '../pdfMetadata'
import { metadataValue, titleFromFileName } from '../metadataText'

function raw(
  info: Record<string, unknown>,
  xmp: Record<string, unknown> = {},
  rawXmp = ''
): PdfRawMetadata {
  return {
    info,
    metadata: {
      get: (name: string) => xmp[name] ?? null,
      getRaw: () => rawXmp
    } as unknown as PdfRawMetadata['metadata']
  }
}

describe('pdfMetadata', () => {
  it('prefers XMP over the Info dictionary and joins authors', () => {
    const result = pdfMetadata(
      raw(
        { Title: 'Info', Author: 'Info Autor' },
        { 'dc:title': 'Bindung  und\nTrauma', 'dc:creator': ['A. Muster', 'B. Beispiel'] }
      )
    )
    expect(result).toEqual({
      title: 'Bindung und Trauma',
      author: 'A. Muster; B. Beispiel',
      year: null
    })
  })

  it('falls back to the Info dictionary when XMP holds junk', () => {
    const result = pdfMetadata(
      raw(
        { Title: 'Echter Titel', Author: 'Autorin' },
        { 'dc:title': 'untitled', 'dc:creator': [] }
      )
    )
    expect(result).toMatchObject({ title: 'Echter Titel', author: 'Autorin' })
  })

  it('reads the year from XMP, also from the attribute form', () => {
    expect(pdfMetadata(raw({}, { 'prism:coverdate': '1987-05-01' })).year).toBe(1987)
    expect(pdfMetadata(raw({}, { 'dc:date': ['2001-02-03'] })).year).toBe(2001)
    expect(
      pdfMetadata(raw({}, {}, '<rdf:Description prism:publicationDate="2015-01-01"/>')).year
    ).toBe(2015)
    expect(pdfMetadata(raw({}, { 'dc:date': '0101-01-01' })).year).toBeNull()
  })

  it('does not take the creation date of the file as year', () => {
    expect(pdfMetadata(raw({ CreationDate: 'D:20240101000000Z' })).year).toBeNull()
  })

  it('copes with a file without metadata', () => {
    expect(pdfMetadata({})).toEqual({ title: null, author: null, year: null })
  })
})

describe('metadata text', () => {
  it.each([
    '',
    '  ',
    'Untitled',
    'unbenannt',
    'Unknown',
    'anonymous',
    'Dokument1',
    'Microsoft Word - Entwurf',
    'satz.indd',
    'Artikel.PDF'
  ])('ignores %j', (value) => {
    expect(metadataValue(value)).toBeNull()
  })

  it('cuts to 500 characters without splitting a character', () => {
    expect(metadataValue('a'.repeat(499) + '😀')).toBe('a'.repeat(499))
    expect(metadataValue('a'.repeat(600))).toHaveLength(500)
  })

  it('takes the file name as title', () => {
    expect(titleFromFileName('Bindung_und_Trauma.v2.pdf')).toBe('Bindung und Trauma.v2')
    expect(titleFromFileName('___.pdf')).toBe('Ohne Titel')
  })
})
