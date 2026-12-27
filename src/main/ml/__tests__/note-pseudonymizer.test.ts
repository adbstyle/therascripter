import { describe, it, expect } from 'vitest'
import { mergeIntoNote } from '../note-pseudonymizer'
import { noteDocText, textToNoteDoc } from '../../../shared/utils/noteDocument'
import type { MergedEntity } from '../../../shared/types/NerTypes'
import type { PlaceholderType } from '../../../shared/types'
import type { TipTapDocument } from '../../../shared/types/TipTapDocument'

/** Funde für die genannten Texte an jeder Stelle. */
function find(
  document: TipTapDocument,
  terms: string[],
  type: PlaceholderType = 'PERSON'
): MergedEntity[] {
  return noteDocText(document, 'original')
    .split('\n')
    .flatMap((line, segmentIndex) =>
      terms.flatMap((text) => {
        const charStart = line.indexOf(text)
        if (charStart < 0) return []
        const charEnd = charStart + text.length
        return [{ text, type, source: 'ner' as const, segmentIndex, charStart, charEnd }]
      })
    )
}

const empty = (text: string): TipTapDocument => textToNoteDoc(text)
const token = (result: { document: TipTapDocument }): string =>
  noteDocText(result.document, 'token')

describe('mergeIntoNote (#265)', () => {
  it('nummeriert in der Reihenfolge des Vorkommens und verbindet Namensformen', () => {
    const document = empty('Müller kam.\nDann Keller und Anna Müller.')
    const result = mergeIntoNote(document, {}, find(document, ['Müller', 'Keller', 'Anna Müller']))
    // «Müller» in Zeile 2 steckt in «Anna Müller»
    expect(token(result)).toBe('[PERSON 1] kam.\nDann [PERSON 2] und [PERSON 1].')
    expect(result.entityMap['person-1'].original).toBe('Anna Müller')
    expect(noteDocText(result.document, 'original')).toBe(noteDocText(document, 'original'))
  })

  it('ein zweiter Lauf behält die Nummern und setzt nur Neues ein', () => {
    const first = mergeIntoNote(
      empty('Anna Keller'),
      {},
      find(empty('Anna Keller'), ['Anna Keller'])
    )
    const changed = {
      type: 'doc' as const,
      content: [...empty('Beat war da').content, ...first.document.content]
    }
    const second = mergeIntoNote(changed, first.entityMap, find(changed, ['Beat', 'Anna Keller']))
    expect(token(second)).toBe('[PERSON 2] war da\n[PERSON 1]')
    expect(second.added).toBe(1)
  })

  it('wörtliche Platzhalter bleiben, neue Nummern liegen darüber', () => {
    const document = empty('[PERSON 3] traf Beat und [PERSON]')
    const result = mergeIntoNote(document, {}, find(document, ['PERSON', 'Beat']))
    expect(token(result)).toBe('[PERSON 3] traf [PERSON 4] und [PERSON]')
  })

  it('zwei Personen mit gleichem Nachnamen bleiben zwei, der Nachname allein ist eine dritte', () => {
    const document = empty('Anna Weber\nPeter Weber\nWeber')
    const result = mergeIntoNote(
      document,
      {},
      find(document, ['Anna Weber', 'Peter Weber', 'Weber'])
    )
    expect(token(result)).toBe('[PERSON 1]\n[PERSON 2]\n[PERSON 3]')
  })

  it('ragt ein Fund über einen Platzhalter, wird auch der Rest ersetzt, nicht die Anrede', () => {
    const first = mergeIntoNote(empty('Müller'), {}, find(empty('Müller'), ['Müller']))
    const changed = (before: string): TipTapDocument => ({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: before }, ...first.document.content[0].content]
        }
      ]
    })
    const anna = changed('Anna ')
    expect(token(mergeIntoNote(anna, first.entityMap, find(anna, ['Anna Müller'])))).toBe(
      '[PERSON 2] [PERSON 1]'
    )
    const titled = changed('Dr. ')
    expect(token(mergeIntoNote(titled, first.entityMap, find(titled, ['Dr. Müller'])))).toBe(
      'Dr. [PERSON 1]'
    )
  })

  it('ein späterer voller Name passt nicht über den Nachnamen zu einem anderen', () => {
    const before = empty('Anna Müller kam. Müller war müde.')
    const first = mergeIntoNote(before, {}, [
      ...find(before, ['Anna Müller']),
      { ...find(before, ['war'])[0], text: 'Müller', charStart: 17, charEnd: 23 }
    ])
    expect(token(first)).toBe('[PERSON 1] kam. [PERSON 1] war müde.')
    const changed = {
      type: 'doc' as const,
      content: [...first.document.content, ...empty('Peter Müller rief an.').content]
    }
    const second = mergeIntoNote(changed, first.entityMap, find(changed, ['Peter Müller']))
    expect(token(second)).toBe('[PERSON 1] kam. [PERSON 1] war müde.\n[PERSON 2] rief an.')
  })
})
