import { describe, it, expect } from 'vitest'
import {
  cleanLiteratureText,
  continuesPrevious,
  countWords,
  joinAcrossParts,
  literatureParagraphs,
  literatureReadability,
  paragraphOffset
} from '../literatureText'
import { literatureDeletionDetails } from '../literatureDeletionDetails'

describe('cleanLiteratureText', () => {
  it('normalisiert Zeichen, Leerraum und Zeilen', () => {
    const raw =
      ' \uFB01nden\u00AD und\t\u00A0su\u200Bchen\u0007 \r\n\r\n  Mu\u0308ller \uD800 x\uFEFF\u2028Ende '
    expect(cleanLiteratureText(raw)).toBe('finden und suchen\nMüller x\nEnde')
  })

  it('ist idempotent und lässt Zeichen ausserhalb der BMP stehen', () => {
    for (const raw of ['a\u00AD\u0301 \u{1F600}', '\u2000a\u2000\n\n\uDC00b', '\uFB00\u0308']) {
      const once = cleanLiteratureText(raw)
      expect(cleanLiteratureText(once)).toBe(once)
    }
    expect(cleanLiteratureText('\u{1F600}')).toBe('\u{1F600}')
    expect(cleanLiteratureText(' \n\t')).toBe('')
  })
})

describe('Absätze und Seitenwechsel', () => {
  it('nennt jeden Absatz mit seinen Stellen', () => {
    expect(literatureParagraphs('ab\ncde')).toEqual([
      { start: 0, end: 2, text: 'ab' },
      { start: 3, end: 6, text: 'cde' }
    ])
    expect(literatureParagraphs('')).toEqual([])
    expect(paragraphOffset('ab\ncde', 1)).toBe(3)
    expect(paragraphOffset('ab\ncde', 9)).toBe(3)
    expect(paragraphOffset('', 0)).toBe(0)
  })

  it('erkennt fortgesetzte Sätze', () => {
    expect(continuesPrevious('Die Therapie', 'beginnt heute.')).toBe(true)
    expect(continuesPrevious('Er sagte «ja.»', 'und ging')).toBe(false)
    expect(continuesPrevious('Folgendes:', 'erstens')).toBe(false)
    expect(continuesPrevious('Die Therapie', 'Sie beginnt')).toBe(false)
  })

  it('verbindet PDF-Seiten, EPUB-Abschnitte nie', () => {
    expect(joinAcrossParts('Psycho-', 'therapie', 'pdf')).toEqual({
      dropHyphen: true,
      separator: ''
    })
    expect(joinAcrossParts('die', 'Zeit', 'pdf')).toEqual({ dropHyphen: false, separator: '\n' })
    expect(joinAcrossParts('in der', 'folge', 'pdf')).toEqual({
      dropHyphen: false,
      separator: ' '
    })
    expect(joinAcrossParts('Psycho-', 'therapie', 'epub')).toEqual({
      dropHyphen: false,
      separator: '\n'
    })
  })
})

describe('Umfang und Lesbarkeit', () => {
  it('zählt Wörter', () => {
    expect(countWords('  eins zwei\ndrei ')).toBe(3)
    expect(countWords('')).toBe(0)
  })

  it('leitet die Lesbarkeit aus den Zählern ab', () => {
    const work = {
      textGen: 1,
      buildPending: false,
      wordCount: 10,
      textlessCount: 0,
      failedCount: 0
    }
    expect(literatureReadability(work)).toBe('full')
    expect(literatureReadability({ ...work, failedCount: 1 })).toBe('partial')
    expect(literatureReadability({ ...work, wordCount: 0 })).toBe('none')
    expect(literatureReadability({ ...work, textGen: 0, buildPending: true })).toBeNull()
    expect(literatureReadability({ ...work, textGen: 0, wordCount: 0 })).toBe('none')
  })

  it('nennt im Entfernen-Dialog Text nur, wenn es einen gibt', () => {
    expect(literatureDeletionDetails({ textGen: 0 })).toEqual([
      'Originaldatei',
      'Titel, Autor und Jahr',
      'Verknüpfungen'
    ])
    expect(literatureDeletionDetails({ textGen: 1 })).toContain('Für die Suche aufbereitete Texte')
  })
})
