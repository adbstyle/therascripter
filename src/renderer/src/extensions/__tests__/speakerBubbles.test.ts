import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { TextSelection } from '@tiptap/pm/state'
import { createTestEditor, type TestEditorHandle } from '../../../../test-support/createTestEditor'
import { serializeClipboardText } from '../../utils/clipboardText'
import { _resetViewModeStoreForTests } from '../../viewMode/viewModeStore'
import { bubbleLayout, setSpeakerBubbles, speakerBubblesKey } from '../speakerBubbles'
import type { TipTapDocument, TipTapParagraph } from '../../../../shared/types/TipTapDocument'

type Content = NonNullable<TipTapParagraph['content']>[number]

const speaker = (key: string): Content => ({
  type: 'speakerLabel',
  attrs: { speaker: key, label: `Person ${key}` }
})
const time: Content = {
  type: 'timestamp',
  attrs: { seconds: 0, formatted: '00:00:00' }
}
const text = (value: string): Content => ({ type: 'text', text: value })
const paragraph = (...content: Content[]) => ({
  type: 'paragraph' as const,
  content
})

/** Aufbau wie aus der Verarbeitung: Zeit, Leerraum, Sprecher, Leerraum, Text. */
const turn = (key: string, value: string) =>
  paragraph(time, text(' '), speaker(key), text(` ${value}`))

const doc = (...content: ReturnType<typeof paragraph>[]): TipTapDocument => ({
  type: 'doc',
  content
})

const TRANSCRIPT = doc(
  turn('A', 'Wie war Ihre Woche?'),
  turn('B', 'Ganz gut.'),
  turn('A', 'Schön.')
)

const handles: TestEditorHandle[] = []

beforeEach(() => {
  document.elementFromPoint = () => null
})
afterEach(() => {
  Reflect.deleteProperty(document, 'elementFromPoint')
  for (const handle of handles.splice(0)) handle.destroy()
  _resetViewModeStoreForTests()
})

function open(document: TipTapDocument = TRANSCRIPT, onUpdate?: () => void): TestEditorHandle {
  const handle = createTestEditor({
    initialDoc: document,
    clipboardTextSerializer: serializeClipboardText
  })
  handles.push(handle)
  if (onUpdate) handle.editor.on('update', onUpdate)
  return handle
}

const select = (handle: TestEditorHandle, ...selfKeys: string[]): void =>
  handle.editor.view.dispatch(setSpeakerBubbles(handle.editor.state, selfKeys))

const paragraphs = (handle: TestEditorHandle): Element[] => [
  ...handle.editor.view.dom.querySelectorAll(':scope > p')
]

/** Je Absatz: 'left', 'right' oder 'plain'. */
const sides = (handle: TestEditorHandle): string[] =>
  paragraphs(handle).map((p) => {
    if (!p.classList.contains('speaker-bubble')) return 'plain'
    return p.classList.contains('speaker-bubble-self') ? 'right' : 'left'
  })

/** Position in Absatz `index`, `offset` Stellen hinter dessen Anfang. */
function at(handle: TestEditorHandle, index: number, offset: number): number {
  let pos = 0
  for (let i = 0; i < index; i++) pos += handle.editor.state.doc.child(i).nodeSize
  return pos + 1 + offset
}

const endOf = (handle: TestEditorHandle, index: number): number =>
  at(handle, index, handle.editor.state.doc.child(index).content.size)

/** Die Decorations des Plugins, vergleichbar. */
function decorationsOf(handle: TestEditorHandle) {
  return speakerBubblesKey
    .getState(handle.editor.state)!
    .decorations.find()
    .map((d) => [
      d.from,
      d.to,
      (d as unknown as { type: { attrs: { class: string } } }).type.attrs.class
    ])
    .sort((a, b) => Number(a[0]) - Number(b[0]) || String(a[2]).localeCompare(String(b[2])))
}

/** Was ein frisch geöffneter Editor mit demselben Dokument zeigen würde. */
function freshDecorationsOf(handle: TestEditorHandle, ...selfKeys: string[]) {
  const fresh = open(handle.editor.getJSON() as TipTapDocument)
  select(fresh, ...selfKeys)
  return decorationsOf(fresh)
}

describe('Sprechblasen im Transkript', () => {
  it('setzt die Sprecher des Users rechts, alle anderen links', () => {
    const handle = open()
    expect(sides(handle)).toEqual(['left', 'left', 'left'])
    select(handle, 'A')
    expect(sides(handle)).toEqual(['right', 'left', 'right'])
    select(handle, 'B')
    expect(sides(handle)).toEqual(['left', 'right', 'left'])
    select(handle)
    expect(sides(handle)).toEqual(['left', 'left', 'left'])
  })

  it('lässt ein Dokument ohne Sprecher, wie es ist', () => {
    const handle = open(doc(paragraph(text('Bericht.')), paragraph(text('Befund.'))))
    expect(sides(handle)).toEqual(['plain', 'plain'])
    expect(handle.editor.view.dom.querySelector('[class*="speaker-"]')).toBeNull()
  })

  it('lässt Text vor dem ersten Sprecher ohne Blase', () => {
    const handle = open(doc(paragraph(text('Vorbemerkung')), turn('A', 'Hallo.')))
    expect(sides(handle)).toEqual(['plain', 'left'])
  })

  it('nennt den Namen mitten im Absatz nicht als Zeile und führt ihn weiter', () => {
    const handle = open(
      doc(
        turn('A', 'Er sagte:'),
        paragraph(text('Also '), speaker('B'), text(' nein')),
        paragraph(text('weiter'))
      )
    )
    select(handle, 'B')
    // Der Absatz gehört seinem ersten Sprecher, der nächste dem letzten darüber
    expect(sides(handle)).toEqual(['left', 'right', 'right'])
    expect(bubbleLayout(handle.editor.state.doc)[1]).toMatchObject({ heading: null, gaps: [] })
    const second = paragraphs(handle)[1]
    expect(second.querySelector('[class*="speaker-"]')).toBeNull()
  })

  it('setzt nach Enter eine Fortsetzung ohne Namen auf derselben Seite', () => {
    const handle = open()
    select(handle, 'B')
    handle.setSelection(endOf(handle, 1), endOf(handle, 1))
    handle.editor.commands.splitBlock()
    expect(sides(handle)).toEqual(['left', 'right', 'right', 'left'])
    expect(bubbleLayout(handle.editor.state.doc)[2]).toMatchObject({ speaker: 'B', heading: null })
  })

  it('nimmt den Leerraum um den Namen aus dessen Zeile', () => {
    const handle = open()
    const first = paragraphs(handle)[0]
    expect(first.querySelectorAll('.speaker-heading')).toHaveLength(1)
    const gaps = [...first.querySelectorAll('[class^="speaker-gap"]')]
    expect(gaps.map((gap) => gap.textContent)).toEqual([' ', ' '])
  })

  it('behält in einem Absatz nur mit Namen den Leerraum dahinter', () => {
    const handle = open(doc(paragraph(time, text(' '), speaker('A'), text(' '))))
    const [bubble] = bubbleLayout(handle.editor.state.doc)
    expect(bubble.heading).not.toBeNull()
    expect(bubble.gaps).toHaveLength(1)
    expect(bubble.gaps[0].to).toBe(bubble.heading!.from)
  })

  it.each([
    // [Weg, von (Absatz, Stelle), nach, erwartet]
    ['von oben (Pfeil ab)', [0, 'end'], [1, 2], [1, 4]],
    ['auf der Namenszeile von unten (Pfeil auf)', [1, 8], [1, 2], [0, 'end']],
    ['mit Pfeil links vor den Namen', [1, 3], [1, 2], [0, 'end']],
    ['ganz oben von unten', [0, 8], [0, 2], [0, 4]]
  ] as const)('lässt den Cursor nicht vor dem Namen: %s', (_name, from, to, expected) => {
    const handle = open()
    const position = ([index, offset]: readonly [number, number | 'end']): number =>
      offset === 'end' ? endOf(handle, index) : at(handle, index, offset)
    handle.setSelection(position(from), position(from))
    handle.setSelection(position(to), position(to))
    expect(handle.editor.state.selection.head).toBe(position(expected))
  })

  it('setzt den Cursor nach einem Klick vor den Namen erst beim Loslassen an den Textanfang', () => {
    vi.useFakeTimers()
    const handle = open()
    handle.setSelection(endOf(handle, 2), endOf(handle, 2))
    const { view } = handle.editor
    view.dom.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    const click = TextSelection.create(view.state.doc, at(handle, 1, 2))
    view.dispatch(view.state.tr.setSelection(click).setMeta('pointer', true))
    // Noch gedrückt: ein Versetzen bräche das Ziehen ab
    expect(handle.editor.state.selection.head).toBe(at(handle, 1, 2))
    document.dispatchEvent(new MouseEvent('mouseup'))
    vi.runAllTimers()
    expect(handle.editor.state.selection.head).toBe(at(handle, 1, 4))
    vi.useRealTimers()
  })

  it('setzt Pos1 hinter das Leerzeichen, Pfeil links führt in den Absatz davor', () => {
    const handle = open()
    const move = (key: string, offset: number): void => {
      handle.setSelection(at(handle, 1, 8), at(handle, 1, 8))
      handle.editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      handle.setSelection(at(handle, 1, offset), at(handle, 1, offset))
    }
    move('Home', 3)
    expect(handle.editor.state.selection.head).toBe(at(handle, 1, 4))
    move('ArrowLeft', 3)
    expect(handle.editor.state.selection.head).toBe(endOf(handle, 0))
  })

  it('lässt eine Auswahl, die vor dem Namen beginnt, stehen', () => {
    const handle = open()
    handle.setSelection(at(handle, 1, 2), at(handle, 1, 8))
    expect(handle.editor.state.selection.from).toBe(at(handle, 1, 2))
  })

  it('ändert weder das Dokument noch meldet es eine Änderung', () => {
    const onUpdate = vi.fn()
    const handle = open(TRANSCRIPT, onUpdate)
    const before = handle.editor.state.doc
    select(handle, 'A')
    expect(handle.editor.state.doc).toBe(before)
    expect(onUpdate).not.toHaveBeenCalled()
    expect(handle.editor.can().undo()).toBe(false)
  })

  it.each([
    [
      'Tippen im Text',
      (h: TestEditorHandle) => h.insertText(endOf(h, 0), ' Und heute?'),
      (h: TestEditorHandle) => h.insertText(at(h, 1, 6), 'x')
    ],
    [
      'Tippen vor und hinter dem Namen',
      (h: TestEditorHandle) => h.insertText(at(h, 0, 3), 'x'),
      (h: TestEditorHandle) => h.insertText(at(h, 1, 1), 'y')
    ],
    [
      'Teilen und Verbinden',
      (h: TestEditorHandle) => {
        h.setSelection(at(h, 1, 7), at(h, 1, 7))
        h.editor.commands.splitBlock()
      },
      (h: TestEditorHandle) => {
        h.setSelection(at(h, 2, 0), at(h, 2, 0))
        h.editor.commands.joinBackward()
      }
    ],
    [
      'Rückgängig',
      (h: TestEditorHandle) =>
        h.editor.commands.deleteRange({ from: at(h, 1, 2), to: at(h, 1, 3) }),
      (h: TestEditorHandle) => h.editor.commands.undo()
    ],
    [
      'Ersetzen eines ganzen Absatzes durch denselben',
      (h: TestEditorHandle) => {
        const from = at(h, 1, 0) - 1
        const node = h.editor.state.doc.child(1)
        h.editor.view.dispatch(h.editor.state.tr.replaceWith(from, from + node.nodeSize, node))
      },
      (h: TestEditorHandle) =>
        h.editor.commands.setContent(h.editor.getJSON(), { emitUpdate: false })
    ]
  ])('zeigt nach %s dasselbe wie frisch geöffnet', (_name, first, second) => {
    const handle = open()
    select(handle, 'B')
    for (const step of [first, second]) {
      step(handle)
      expect(decorationsOf(handle)).toEqual(freshDecorationsOf(handle, 'B'))
    }
  })

  it('lässt die Zwischenablage unverändert', () => {
    const handle = open()
    select(handle, 'A')
    const serialize = () => {
      handle.editor.commands.selectAll()
      const slice = handle.editor.state.selection.content()
      const { dom, text: plain } = handle.editor.view.serializeForClipboard(slice)
      // Die Herkunft der Sprecher ist je Editorzustand ein Zufallswert
      return { html: dom.innerHTML.replace(/@[0-9a-f-]{36}/g, '@x'), plain }
    }
    const withBubbles = serialize()
    handle.editor.unregisterPlugin(speakerBubblesKey)
    expect(serialize()).toEqual(withBubbles)
    expect(withBubbles.html).not.toContain('speaker-')
  })
})
