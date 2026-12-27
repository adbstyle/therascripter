import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  acquireNoteEditor,
  AUTOSAVE_DELAY_MS,
  NOTE_TOO_LONG_ERROR,
  releaseNoteEditor,
  resetNoteDrafts,
  suspendNoteDraft,
  type NoteEditor
} from '../noteDrafts'
import { textToNoteDoc } from '../../../../shared/utils/noteDocument'
import type { TipTapDocument } from '../../../../shared/types/TipTapDocument'
import { flushPendingEdits } from '../../services/pendingEdits'
import { createMockApi, emitApiEvent } from '../../test/mockApi'
import { makeNote } from '../../test/noteFixtures'
import type { SaveNoteResult } from '../../../../shared/types/Note'

let save: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.useFakeTimers()
  resetNoteDrafts()
  let rev = 2
  save = vi.fn(async (): Promise<SaveNoteResult> => ({ ok: true, rev: ++rev }))
  window.api = createMockApi({ notes: { save } })
})

afterEach(() => {
  vi.useRealTimers()
})

const edit = (editor: NoteEditor, text: string): void => editor.change(textToNoteDoc(text), {})

const chipDoc = (tail = ''): TipTapDocument => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        {
          type: 'placeholderChip',
          attrs: {
            entityId: 'person-1',
            type: 'PERSON',
            number: 1,
            source: 'ner',
            original: 'Anna'
          }
        },
        ...(tail ? [{ type: 'text' as const, text: tail }] : [])
      ]
    }
  ]
})

const idle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS)

describe('noteDrafts (#265 AK 3)', () => {
  it('speichert nach der Tipp-Pause mit dem Stand, auf dem geschrieben wurde', async () => {
    const editor = acquireNoteEditor(makeNote())
    edit(editor, 'a')
    edit(editor, 'ab')
    expect(save).not.toHaveBeenCalled()
    await idle()
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith({ id: 'n1', text: 'ab', baseRev: 2 })
    expect(editor.getState().status).toBe('saved')
  })

  it('sendet eine Eingabe während einer laufenden Anfrage danach, nie gleichzeitig', async () => {
    let answer: (value: SaveNoteResult) => void = () => {}
    save.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const editor = acquireNoteEditor(makeNote())
    edit(editor, 'eins')
    await idle()
    edit(editor, 'zwei')
    await idle()
    expect(save).toHaveBeenCalledTimes(1)
    answer({ ok: true, rev: 3 })
    await idle()
    expect(save).toHaveBeenLastCalledWith({ id: 'n1', text: 'zwei', baseRev: 3 })
  })

  it('übernimmt eine Änderung von aussen nur ohne ungespeicherte Eingabe', async () => {
    const editor = acquireNoteEditor(makeNote())
    editor.adopt(makeNote({ text: 'von der KI', rev: 3 }))
    expect(editor.getState()).toMatchObject({
      text: 'von der KI',
      documentSeq: 1,
      externalText: true
    })
    edit(editor, 'meins')
    editor.adopt(makeNote({ text: 'wieder KI', rev: 4 }))
    expect(editor.getState().text).toBe('meins')
  })

  it('hält bei einem Konflikt an und lässt den USER entscheiden', async () => {
    const theirs = makeNote({ text: 'KI', rev: 5 })
    save.mockResolvedValueOnce({ ok: false, reason: 'conflict', note: theirs })
    const editor = acquireNoteEditor(makeNote())
    edit(editor, 'meins')
    await idle()
    edit(editor, 'meins!')
    await idle()
    expect(save).toHaveBeenCalledTimes(1)
    expect(editor.getState().conflict).toBe(true)
    editor.takeTheirs()
    expect(editor.getState()).toMatchObject({ text: 'KI', conflict: false, status: 'saved' })
  })

  it('lässt beim Flush die sichtbare Fassung des USERS gewinnen', async () => {
    save.mockResolvedValueOnce({
      ok: false,
      reason: 'conflict',
      note: makeNote({ text: 'KI', rev: 5 })
    })
    const editor = acquireNoteEditor(makeNote())
    edit(editor, 'meins')
    await idle()
    await flushPendingEdits()
    expect(save).toHaveBeenLastCalledWith({ id: 'n1', text: 'meins', baseRev: 5, force: true })
    expect(editor.getState().conflict).toBe(false)
  })

  it('lässt die sichtbare Fassung auch gewinnen, wenn erst der Flush den Konflikt meldet', async () => {
    save.mockResolvedValueOnce({
      ok: false,
      reason: 'conflict',
      note: makeNote({ text: 'KI', rev: 5 })
    })
    const editor = acquireNoteEditor(makeNote())
    edit(editor, 'meins')
    await flushPendingEdits()
    expect(save).toHaveBeenCalledTimes(2)
    expect(save).toHaveBeenLastCalledWith({ id: 'n1', text: 'meins', baseRev: 5, force: true })
    expect(editor.getState().conflict).toBe(false)
  })

  it('sendet einen zu langen Text nicht und meldet es', async () => {
    const editor = acquireNoteEditor(makeNote())
    edit(editor, 'x'.repeat(20_001))
    await idle()
    expect(save).not.toHaveBeenCalled()
    expect(editor.getState().error).toBe(NOTE_TOO_LONG_ERROR)
  })

  it('speichert nach dem Unterdrücken oder Löschen nicht nach', async () => {
    const editor = acquireNoteEditor(makeNote())
    edit(editor, 'neu')
    suspendNoteDraft('n1')
    await idle()
    emitApiEvent(window.api, 'notes.onChanged', { deletedIds: ['n1'] })
    await flushPendingEdits()
    expect(save).not.toHaveBeenCalled()
  })

  it('verwirft eine leere Notiz erst nach dem letzten Verlassen, nicht beim Doppel-Mount', async () => {
    const note = makeNote({ text: '', rev: 1 })
    releaseNoteEditor(acquireNoteEditor(note))
    const second = acquireNoteEditor(note)
    await idle()
    expect(window.api.notes.discardIfEmpty).not.toHaveBeenCalled()
    releaseNoteEditor(second)
    await idle()
    expect(window.api.notes.discardIfEmpty).toHaveBeenCalledWith('n1')
  })

  it('erzwingt nichts mehr, wenn «Meine Fassung» dem Stand der KI-Anwendung gleicht', async () => {
    save.mockResolvedValueOnce({
      ok: false,
      reason: 'conflict',
      note: makeNote({ text: 'gleich', rev: 3 })
    })
    const editor = acquireNoteEditor(makeNote())
    edit(editor, 'gleich')
    await idle()
    expect(editor.getState().conflict).toBe(true)
    editor.keepMine()
    await idle()
    edit(editor, 'gleich und mehr')
    await idle()
    expect(save).toHaveBeenLastCalledWith({ id: 'n1', text: 'gleich und mehr', baseRev: 3 })
  })

  it('speichert Platzhalter als Dokument mit EntityMap', async () => {
    const editor = acquireNoteEditor(makeNote({ text: 'Anna' }))
    editor.change(chipDoc(), {})
    await idle()
    expect(save).toHaveBeenCalledWith({ id: 'n1', document: chipDoc(), entityMap: {}, baseRev: 2 })
  })

  it('übernimmt eine Pseudonymisierung ohne den Hinweis auf eine KI-Anwendung', () => {
    const editor = acquireNoteEditor(makeNote({ text: 'Anna' }))
    editor.adopt(makeNote({ text: 'Anna', document: chipDoc(), rev: 3 }))
    expect(editor.getState()).toMatchObject({
      document: chipDoc(),
      documentSeq: 1,
      externalText: false
    })
  })

  it('führt Eingabe und inzwischen gesetzte Platzhalter ohne Rückfrage zusammen', async () => {
    save.mockResolvedValueOnce({
      ok: false,
      reason: 'conflict',
      note: makeNote({ text: 'Anna', document: chipDoc(), rev: 3 })
    })
    const editor = acquireNoteEditor(makeNote({ text: 'Anna' }))
    edit(editor, 'Anna\nweiter')
    await idle()
    expect(editor.getState()).toMatchObject({ conflict: false, text: 'Anna\nweiter' })
    expect(save).toHaveBeenLastCalledWith({
      id: 'n1',
      baseRev: 3,
      entityMap: {},
      document: { type: 'doc', content: [chipDoc().content[0], textToNoteDoc('weiter').content[0]] }
    })
  })
})
