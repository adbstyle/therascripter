import { describe, it, expect } from 'vitest'
import {
  carryChips,
  deriveNoteContent,
  noteDocText,
  normalizeNoteDoc,
  reconcileNoteEntityMap,
  textToNoteDoc
} from '../noteDocument'
import type { TipTapDocument, TipTapPlaceholderChip } from '../../types/TipTapDocument'
import { NoteSaveSchema } from '../../validation/note-schemas'

const chip = (original: string, number = 1): TipTapPlaceholderChip => ({
  type: 'placeholderChip',
  attrs: { entityId: `person-${number}`, type: 'PERSON', number, source: 'ner', original }
})
const doc = (...lines: TipTapDocument['content'][number]['content'][]): TipTapDocument => ({
  type: 'doc',
  content: lines.map((content) => ({ type: 'paragraph', content }))
})

describe('noteDocument (#265)', () => {
  it.each(['', 'a', '\n\n  a \n\nb\n', 'a\r\nb'])('Text bleibt Zeichen für Zeichen: %j', (text) => {
    expect(noteDocText(textToNoteDoc(text), 'original')).toBe(text)
  })

  it('leitet Klartext, Platzhaltertext und EntityMap ab, ohne zu trimmen', () => {
    const document = doc([], [{ type: 'text', text: ' Bei ' }, chip('Anna')], [])
    expect(
      deriveNoteContent({ document: null, entityMap: null }, { document, entityMap: {} })
    ).toEqual({
      text: '\n Bei Anna\n',
      pseudoText: '\n Bei [PERSON 1]\n',
      document,
      entityMap: {
        'person-1': {
          original: 'Anna',
          placeholder: '[PERSON 1]',
          type: 'PERSON',
          source: 'ner'
        }
      }
    })
  })

  it('ohne Platzhalter wird nichts neben dem Text gespeichert', () => {
    expect(
      deriveNoteContent(
        { document: null, entityMap: null },
        { document: textToNoteDoc('a'), entityMap: {} }
      )
    ).toEqual({ text: 'a', document: null, entityMap: null, pseudoText: null })
  })

  it('entfernt Originale ohne Platzhalter aus der EntityMap', () => {
    const entry = {
      original: 'X',
      placeholder: '[PERSON 9]',
      type: 'PERSON',
      source: 'ner'
    } as const
    expect(reconcileNoteEntityMap(textToNoteDoc('X'), { 'person-9': entry })).toEqual({})
  })

  it('lässt nur Absätze, Text und Platzhalter zu', () => {
    const result = normalizeNoteDoc({
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: 'a', marks: [{ type: 'bold' }] },
                { type: 'hardBreak' },
                { type: 'speakerLabel', attrs: { label: 'Person A' } },
                { type: 'text', text: 'b\nc' },
                { type: 'placeholderChip', attrs: { original: 'kaputt' } }
              ]
            }
          ]
        }
      ]
    })
    expect(result).toEqual(
      doc(
        [{ type: 'text', text: 'a' }],
        [{ type: 'text', text: 'b' }],
        [
          { type: 'text', text: 'c' },
          { type: 'text', text: 'kaputt' }
        ]
      )
    )
  })

  it('reiner Text behält die Platzhalter unveränderter Zeilen, der Reihe nach', () => {
    const old = doc([chip('Anna', 1)], [{ type: 'text', text: 'x' }], [chip('Anna', 2)])
    const next = carryChips(old, 'neu\nAnna\nAnna\nAnna!')
    expect(noteDocText(next, 'token')).toBe('neu\n[PERSON 1]\n[PERSON 2]\nAnna!')
  })

  it('das IPC-Schema nimmt Text oder Dokument, nichts sonst', () => {
    const base = { id: 'n', baseRev: 1 }
    const document = doc([chip('Anna')], [])
    expect(NoteSaveSchema.safeParse({ ...base, document, entityMap: {} }).success).toBe(true)
    expect(NoteSaveSchema.safeParse({ ...base, text: 'a' }).success).toBe(true)
    expect(NoteSaveSchema.safeParse({ ...base, text: 'a', document, entityMap: {} }).success).toBe(
      false
    )
    expect(
      NoteSaveSchema.safeParse({
        ...base,
        document: { type: 'doc', content: [{ type: 'heading', content: [] }] },
        entityMap: {}
      }).success
    ).toBe(false)
  })

  it('behält keine Schreibweise, die in keinem Platzhalter mehr steht', () => {
    const map = {
      'person-1': {
        original: 'Anna Müller',
        placeholder: '[PERSON 1]',
        type: 'PERSON' as const,
        source: 'ner' as const
      }
    }
    expect(reconcileNoteEntityMap(doc([chip('Anna')]), map)['person-1'].original).toBe('Anna')
  })
})
