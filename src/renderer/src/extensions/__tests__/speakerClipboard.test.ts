import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { createTestEditor, type TestEditorHandle } from '../../../../test-support/createTestEditor'
import { getViewModeStore, _resetViewModeStoreForTests } from '../../viewMode/viewModeStore'
import { serializeClipboardText } from '../../utils/clipboardText'
import { setSpeakerNames, speakerNamesIn } from '../speakerClipboard'
import type { TipTapDocument } from '../../../../shared/types/TipTapDocument'
import type { SpeakerNames } from '../../../../shared/types/Speakers'
import type { ViewMode } from '../../../../shared/types/ViewMode'

/**
 * Speaker names (#257) in Cmd+C / Cmd+V and drag: real events through
 * ProseMirror's own handlers. jsdom has no DataTransfer, so the clipboard is a
 * minimal stand-in.
 */
class FakeClipboardData {
  readonly files: File[] = []
  effectAllowed = ''
  private readonly data = new Map<string, string>()
  setData(type: string, value: string): void {
    this.data.set(type, value)
  }
  getData(type: string): string {
    return this.data.get(type) ?? ''
  }
  clearData(): void {
    this.data.clear()
  }
}

const NAMES: SpeakerNames = { A: 'Klient:in 1' }
const handles: TestEditorHandle[] = []

// jsdom has no layout; ProseMirror asks for the element under a drag
beforeEach(() => {
  document.elementFromPoint = () => null
})
afterEach(() => {
  Reflect.deleteProperty(document, 'elementFromPoint')
  for (const handle of handles.splice(0)) handle.destroy()
  _resetViewModeStoreForTests()
})

function speaker(key: string) {
  return { type: 'speakerLabel' as const, attrs: { speaker: key, label: `Person ${key}` } }
}

/** Two speaker paragraphs, then the empty paste target. */
function transcript(): TipTapDocument {
  return {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          speaker('A'),
          { type: 'text', text: ' Hallo ' },
          {
            type: 'placeholderChip',
            attrs: {
              entityId: 'person-1',
              type: 'PERSON',
              number: 1,
              source: 'ner',
              original: 'Ruth Gerber'
            }
          }
        ]
      },
      { type: 'paragraph', content: [speaker('B'), { type: 'text', text: ' Guten Tag' }] },
      { type: 'paragraph', content: [] }
    ]
  }
}

function open(names: SpeakerNames = NAMES, mode: ViewMode = 'pseudonymized'): TestEditorHandle {
  getViewModeStore().set(mode)
  const handle = createTestEditor({
    initialDoc: transcript(),
    clipboardTextSerializer: serializeClipboardText
  })
  handles.push(handle)
  handle.editor.setEditable(mode !== 'plain', false)
  handle.editor.view.dispatch(setSpeakerNames(handle.editor.state, names))
  return handle
}

function fire(handle: TestEditorHandle, type: string, data: FakeClipboardData): void {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, type.startsWith('dr') ? 'dataTransfer' : 'clipboardData', {
    value: data
  })
  handle.editor.view.dom.dispatchEvent(event)
}

/** Selects both speaker paragraphs. */
function selectTranscript(handle: TestEditorHandle): void {
  const { doc } = handle.editor.state
  handle.setSelection(1, doc.content.size - doc.lastChild!.nodeSize - 1)
}

function copyTranscript(handle: TestEditorHandle, type: 'copy' | 'cut' = 'copy') {
  selectTranscript(handle)
  const data = new FakeClipboardData()
  fire(handle, type, data)
  return data
}

function pasteAtEnd(handle: TestEditorHandle, data: FakeClipboardData): void {
  const end = handle.editor.state.doc.content.size - 1
  handle.setSelection(end, end)
  fire(handle, 'paste', data)
}

function visibleHtml(data: FakeClipboardData): string {
  const container = document.createElement('div')
  container.innerHTML = data.getData('text/html')
  return container.textContent ?? ''
}

function speakersOf(handle: TestEditorHandle): Array<Record<string, unknown>> {
  const attrs: Array<Record<string, unknown>> = []
  handle.editor.state.doc.descendants((node) => {
    if (node.type.name === 'speakerLabel') attrs.push({ ...node.attrs })
  })
  return attrs
}

const A = { speaker: 'A', label: 'Person A' }
const B = { speaker: 'B', label: 'Person B' }

function expectNothingResolvedStored(handle: TestEditorHandle): void {
  const json = JSON.stringify(handle.editor.getJSON())
  expect(json).not.toContain('@')
  expect(json).not.toContain('Klient:in 1')
}

describe('setSpeakerNames', () => {
  it('changes neither document nor selection and triggers no update', () => {
    const handle = open({})
    const { doc, selection } = handle.editor.state
    let updates = 0
    handle.editor.on('update', () => updates++)

    handle.editor.view.dispatch(setSpeakerNames(handle.editor.state, NAMES))

    expect(updates).toBe(0)
    expect(handle.editor.state.doc).toBe(doc)
    expect(handle.editor.state.selection.eq(selection)).toBe(true)
    expect(speakerNamesIn(handle.editor.state)).toEqual(NAMES)
  })

  it('keeps the names while the document is edited', () => {
    const handle = open()
    handle.insertText(2, 'x')
    expect(speakerNamesIn(handle.editor.state)).toEqual(NAMES)
  })
})

describe('copy', () => {
  it.each([
    ['pseudonymized', '[PERSON 1]'],
    ['plain', 'Ruth Gerber']
  ] as const)('%s view: both flavors carry the assigned name', (mode, chipText) => {
    const data = copyTranscript(open(NAMES, mode))

    expect(data.getData('text/plain')).toBe(
      `[Klient:in 1]: Hallo ${chipText}\n[Person B]: Guten Tag`
    )
    expect(visibleHtml(data)).toBe(`[Klient:in 1]: Hallo ${chipText}[Person B]: Guten Tag`)
  })

  it.each(['pseudonymized', 'plain'] as const)('%s view: «Person A» without a name', (mode) => {
    const data = copyTranscript(open({}, mode))

    expect(data.getData('text/plain')).toContain('[Person A]: Hallo')
    expect(visibleHtml(data)).toContain('[Person A]: Hallo')
  })

  it('a single selected speaker carries its name', () => {
    const handle = open()
    handle.setSelection(1, 2)
    const data = new FakeClipboardData()
    fire(handle, 'copy', data)

    expect(data.getData('text/plain')).toBe('[Klient:in 1]:')
    expect(visibleHtml(data)).toBe('[Klient:in 1]:')
  })
})

describe('paste', () => {
  it('in the same editor keeps the speakers, with their stored label', () => {
    const handle = open()
    pasteAtEnd(handle, copyTranscript(handle))

    expect(speakersOf(handle)).toEqual([A, B, A, B])
    expectNothingResolvedStored(handle)
  })

  it('after a cut in the same editor keeps the speakers', () => {
    const handle = open()
    const data = copyTranscript(handle, 'cut')
    expect(speakersOf(handle)).toEqual([])
    pasteAtEnd(handle, data)

    expect(speakersOf(handle)).toEqual([A, B])
    expectNothingResolvedStored(handle)
  })

  it('in another session with the same speaker keys becomes text', () => {
    const data = copyTranscript(open())
    const target = open({ A: 'Therapeut:in 1' })
    pasteAtEnd(target, data)

    expect(speakersOf(target)).toEqual([A, B])
    expect(target.editor.state.doc.textContent).toContain('[Klient:in 1]: Hallo [PERSON 1]')
    expect(JSON.stringify(target.editor.getJSON())).not.toContain('@')
  })

  it('in the same session after it was closed becomes text', () => {
    const first = open()
    const data = copyTranscript(first)
    first.destroy()
    handles.splice(handles.indexOf(first), 1)

    const reopened = open()
    pasteAtEnd(reopened, data)

    expect(speakersOf(reopened)).toEqual([A, B])
    expect(reopened.editor.state.doc.textContent).toContain('[Klient:in 1]: Hallo')
  })

  it('of HTML without origin (older app version) becomes text', () => {
    const handle = open()
    const data = new FakeClipboardData()
    data.setData(
      'text/html',
      '<p><span data-type="speakerLabel" speaker="A" label="Person A">[Person A]:</span> Hoi</p>'
    )
    pasteAtEnd(handle, data)

    expect(speakersOf(handle)).toEqual([A, B])
    expect(handle.editor.state.doc.lastChild!.textContent).toBe('[Person A]: Hoi')
  })
})

describe('scope note', () => {
  const NOTE = 'Sprechernamen aus der Sicht eines von 2 Patientendossiers.'

  function openWithNote(names: SpeakerNames = NAMES): TestEditorHandle {
    const handle = open(names)
    handle.editor.view.dispatch(setSpeakerNames(handle.editor.state, names, NOTE))
    return handle
  }

  function copyAll(handle: TestEditorHandle, type: 'copy' | 'cut' = 'copy'): FakeClipboardData {
    handle.editor.commands.selectAll()
    const data = new FakeClipboardData()
    fire(handle, type, data)
    return data
  }

  it.each([
    ['Cmd+A', copyAll],
    // e.g. dragged from the first to the last character; the empty paragraph does not matter
    ['a text selection of all content', copyTranscript]
  ])('leads both flavors: %s', (_case, copy) => {
    const data = copy(openWithNote())
    expect(data.getData('text/plain')).toMatch(`${NOTE}\n\n[Klient:in 1]: Hallo [PERSON 1]\n`)
    expect(visibleHtml(data)).toMatch(`${NOTE}[Klient:in 1]: Hallo [PERSON 1]`)
  })

  it('is absent from a partial selection', () => {
    const handle = openWithNote()
    handle.setSelection(2, handle.editor.state.doc.content.size)
    const data = new FakeClipboardData()
    fire(handle, 'copy', data)
    expect(data.getData('text/plain')).not.toContain(NOTE)
    expect(visibleHtml(data)).not.toContain(NOTE)
  })

  it('is absent without speakers in the text', () => {
    const handle = openWithNote()
    handle.editor.commands.setContent('<p>Hoi</p>')
    expect(copyAll(handle).getData('text/plain')).toBe('Hoi')
  })

  it.each(['copy', 'cut'] as const)('does not come back into the same editor: %s', (type) => {
    const handle = openWithNote()
    const before = handle.editor.getJSON()
    const data = copyAll(handle, type)
    handle.editor.commands.selectAll()
    fire(handle, 'paste', data)
    expect(handle.editor.getJSON()).toEqual(before)
  })

  it('does not come back when pasted without formatting', () => {
    const handle = openWithNote()
    const data = copyAll(handle)
    handle.setSelection(1, 1)
    // ProseMirror reads Shift from the last key press
    Object.assign(Reflect.get(handle.editor.view, 'input'), { shiftKey: true })
    fire(handle, 'paste', data)
    const { textContent } = handle.editor.state.doc
    expect(textContent).toContain('[Klient:in 1]: Hallo [PERSON 1]')
    expect(textContent).not.toContain(NOTE)
  })

  it('does not come back after the view was changed in between', () => {
    const handle = openWithNote()
    const data = copyAll(handle)
    handle.editor.view.dispatch(setSpeakerNames(handle.editor.state, { A: 'Vater 1' }, null))
    pasteAtEnd(handle, data)
    expect(handle.editor.state.doc.textContent).not.toContain(NOTE)
    expect(speakersOf(handle)).toEqual([A, B, A, B])
  })

  it('arrives in another session as ordinary text, even after a copy there', () => {
    const data = copyAll(openWithNote())
    const target = openWithNote()
    copyAll(target)
    pasteAtEnd(target, data)
    expect(target.editor.state.doc.textContent).toContain(NOTE)
    expect(speakersOf(target)).toEqual([A, B])
  })

  /** Both speaker paragraphs, the first one led by the note as real text. */
  function openWithNoteAsText(): TestEditorHandle {
    const handle = openWithNote()
    const { content = [] } = transcript()
    handle.editor.commands.setContent({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Anfang' }] },
        { type: 'paragraph', content: [{ type: 'text', text: NOTE }] },
        ...content
      ]
    })
    return handle
  }

  /** Everything from the note paragraph on, without the first paragraph. */
  function selectFromNoteText(handle: TestEditorHandle): void {
    const { doc } = handle.editor.state
    const from = doc.child(0).nodeSize + 1
    handle.setSelection(from, doc.content.size - doc.lastChild!.nodeSize - 1)
  }

  const countNotes = (handle: TestEditorHandle): number =>
    handle.editor.state.doc.textContent.split(NOTE).length - 1

  it.each(['copy', 'cut'] as const)('keeps the same words of the transcript: %s', (type) => {
    const handle = openWithNoteAsText()
    copyAll(handle)
    selectFromNoteText(handle)
    const data = new FakeClipboardData()
    fire(handle, type, data)
    pasteAtEnd(handle, data)
    expect(countNotes(handle)).toBe(type === 'copy' ? 2 : 1)
  })

  it('keeps the same words of the transcript in an internal drag', () => {
    const handle = openWithNoteAsText()
    const { view } = handle.editor
    copyAll(handle)
    selectFromNoteText(handle)
    const data = new FakeClipboardData()
    fire(handle, 'dragstart', data)
    view.posAtCoords = () => ({ pos: view.state.doc.content.size - 1, inside: -1 })
    fire(handle, 'drop', data)
    expect(countNotes(handle)).toBe(1)
  })

  it('does not come back when something else was dragged after the copy', () => {
    const handle = openWithNote()
    const data = copyAll(handle)
    handle.setSelection(2, 5)
    fire(handle, 'dragstart', new FakeClipboardData())
    fire(handle, 'dragend', new FakeClipboardData())
    pasteAtEnd(handle, data)
    expect(countNotes(handle)).toBe(0)
  })

  it('does not arrive with an internal drag of everything', () => {
    const handle = openWithNote()
    const { view } = handle.editor
    const data = new FakeClipboardData()
    selectTranscript(handle)
    fire(handle, 'dragstart', data)
    expect(data.getData('text/plain')).toContain(NOTE)
    view.posAtCoords = () => ({ pos: view.state.doc.content.size - 1, inside: -1 })
    fire(handle, 'drop', data)

    expect(view.state.doc.textContent).not.toContain(NOTE)
    expect(speakersOf(handle)).toEqual([A, B])
    expect(handle.getChips().map((c) => c.original)).toEqual(['Ruth Gerber'])
  })
})

describe('internal drag', () => {
  it('keeps chip originals and speakers, with their stored label', () => {
    const handle = open()
    const { view } = handle.editor
    const data = new FakeClipboardData()
    selectTranscript(handle)
    fire(handle, 'dragstart', data)
    expect(data.getData('text/plain')).toContain('[Klient:in 1]: Hallo [PERSON 1]')
    view.posAtCoords = () => ({ pos: view.state.doc.content.size - 1, inside: -1 })
    fire(handle, 'drop', data)

    // moved, not copied
    expect(speakersOf(handle)).toEqual([A, B])
    expect(handle.getChips().map((c) => c.original)).toEqual(['Ruth Gerber'])
    expect(handle.editor.state.doc.lastChild!.textContent).toContain('Guten Tag')
    expectNothingResolvedStored(handle)
  })
})
