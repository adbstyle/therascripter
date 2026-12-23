import { describe, it, expect } from 'vitest'
import { speakerExcerpts } from '../speakerExcerpts'

const speaker = (key: string) => ({
  type: 'speakerLabel',
  attrs: { speaker: key, label: `Person ${key}` }
})
const timestamp = { type: 'timestamp', attrs: { seconds: 5, formatted: '00:00:05' } }
const text = (value: string) => ({ type: 'text', text: value })
const chip = {
  type: 'placeholderChip',
  attrs: { entityId: 'person-1', type: 'PERSON', number: 1, source: 'ner', original: 'Ruth Gerber' }
}
const paragraph = (...content: unknown[]) => ({ type: 'paragraph', content })
const doc = (...content: unknown[]) => ({ type: 'doc', content })

describe('speakerExcerpts', () => {
  it('nennt die Sprecher in der Reihenfolge ihres ersten Auftretens mit den zwei längsten Absätzen', () => {
    const result = speakerExcerpts(
      doc(
        paragraph(speaker('B'), text(' '), timestamp, text(' Guten Tag.')),
        paragraph(speaker('A'), text(' Hallo.')),
        paragraph(speaker('B'), text(' Ja.')),
        paragraph(speaker('B'), text(' Wie war Ihre Woche?'))
      ),
      'pseudonymized'
    )
    expect(result).toEqual([
      { key: 'B', label: 'Person B', quotes: ['Wie war Ihre Woche?', 'Guten Tag.'] },
      { key: 'A', label: 'Person A', quotes: ['Hallo.'] }
    ])
  })

  it('kürzt auf höchstens 140 Zeichen mit «…»', () => {
    const [{ quotes }] = speakerExcerpts(
      doc(
        paragraph(speaker('A'), text('a'.repeat(141))),
        paragraph(speaker('A'), text('b'.repeat(140)))
      ),
      'pseudonymized'
    )
    expect(quotes).toEqual([`${'a'.repeat(139)}…`, 'b'.repeat(140)])
  })

  it('zeigt Platzhalter als Token, im Klartext als Original', () => {
    const transcript = doc(paragraph(speaker('A'), text(' Mit '), chip, text(' gesprochen.')))
    expect(speakerExcerpts(transcript, 'pseudonymized')[0].quotes).toEqual([
      'Mit [PERSON 1] gesprochen.'
    ])
    expect(speakerExcerpts(transcript, 'plain')[0].quotes).toEqual(['Mit Ruth Gerber gesprochen.'])
  })

  it('zählt Absätze ohne Sprecher nicht und führt Sprecher ohne Text ohne Zitat', () => {
    expect(
      speakerExcerpts(
        doc(
          paragraph(text('Ein langer Absatz ohne Sprecher.')),
          paragraph(speaker('A'), text('  '))
        ),
        'pseudonymized'
      )
    ).toEqual([{ key: 'A', label: 'Person A', quotes: [] }])
  })

  it('trennt zusammengefügte Absätze nach Sprecher', () => {
    expect(
      speakerExcerpts(
        doc(paragraph(speaker('A'), text(' Und Sie? '), speaker('B'), text(' Mir geht es gut.'))),
        'pseudonymized'
      )
    ).toEqual([
      { key: 'A', label: 'Person A', quotes: ['Und Sie?'] },
      { key: 'B', label: 'Person B', quotes: ['Mir geht es gut.'] }
    ])
  })

  it('liefert ohne Sprecher oder ohne Dokument nichts', () => {
    expect(speakerExcerpts(doc(paragraph(text('Bericht'))), 'plain')).toEqual([])
    expect(speakerExcerpts(null, 'plain')).toEqual([])
  })
})
