import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Editor } from '@tiptap/core'
import { flushPendingEdits } from '../../services/pendingEdits'
import NotePage from '../NotePage'
import { renderWithProviders } from '../../test/renderWithProviders'
import { createMockApi, emitApiEvent } from '../../test/mockApi'
import { _resetViewModeStoreForTests, setViewMode } from '../../viewMode/viewModeStore'
import { makeDossierRef } from '../../test/dossierFixtures'
import { makeNote } from '../../test/noteFixtures'
import { resetNoteDrafts } from '../../stores/noteDrafts'
import type { Note } from '../../../../shared/types/Note'
import { PageScrollContext } from '../../navigation/useScrollRestoration'
import { chooseCopyOption } from '../../test/copyMenu'

const onBack = vi.fn()

// jsdom kennt kein Layout; ProseMirror fragt beim Klick danach
document.elementFromPoint = () => null
for (const prototype of [Text.prototype, Range.prototype]) {
  Object.assign(prototype, {
    getClientRects: () => [],
    getBoundingClientRect: () => new DOMRect()
  })
}

function renderNote(note: Note | null) {
  const user = userEvent.setup()
  window.api = createMockApi({ notes: { get: vi.fn().mockResolvedValue(note) } })
  renderWithProviders(<NotePage noteId="n1" onBack={onBack} onOpenDossier={vi.fn()} />, {
    route: { kind: 'note', noteId: 'n1' }
  })
  return { user }
}

/** Das Textfeld samt Editor; getippt wird über den Editor (jsdom tippt nicht in ProseMirror). */
async function textField(): Promise<{ field: HTMLElement; editor: Editor }> {
  // useEditor kann die erste Instanz kurz nach dem Einhängen ersetzen
  await screen.findByRole('textbox', { name: 'Text der Notiz' })
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  return waitFor(() => {
    const field = screen.getByRole('textbox', { name: 'Text der Notiz' })
    const { editor } = field as HTMLElement & { editor?: Editor }
    expect(editor).toBeDefined()
    return { field, editor: editor! }
  })
}

function type(editor: Editor, value: string): void {
  act(() => {
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, value)
  })
}

const chipNote = (overrides: Partial<Note> = {}): Note =>
  makeNote({
    text: 'Anna kommt',
    document: {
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
            { type: 'text', text: ' kommt' }
          ]
        }
      ]
    },
    entityMap: {
      'person-1': {
        original: 'Anna',
        placeholder: '[PERSON 1]',
        type: 'PERSON',
        source: 'ner'
      }
    },
    unchecked: false,
    ...overrides
  })

beforeEach(() => {
  _resetViewModeStoreForTests()
  resetNoteDrafts()
  onBack.mockClear()
})

describe('NotePage (#265)', () => {
  // Das injizierte <style> von TipTap verschwindet beim Wechsel (editorStyles.test.ts)
  it('lässt TipTap kein eigenes Stylesheet einfügen', async () => {
    renderNote(chipNote())
    await textField()
    expect(document.querySelector('style[data-tiptap-style]')).toBeNull()
  })

  it('speichert beim Verlassen des Felds und zeigt Platzhalter-Text unverändert', async () => {
    renderNote(makeNote({ text: 'Mit [PERSON 1] gesprochen' }))
    const { field, editor } = await textField()
    expect(field).toHaveTextContent('Mit [PERSON 1] gesprochen')
    act(() => void editor.commands.focus())
    type(editor, '.')
    act(() => editor.view.dom.blur())
    await waitFor(() =>
      expect(window.api.notes.save).toHaveBeenCalledWith({
        id: 'n1',
        text: 'Mit [PERSON 1] gesprochen.',
        baseRev: 2
      })
    )
    expect(await screen.findByText('Gespeichert')).toBeInTheDocument()
  })

  it.each(['Meine Fassung behalten', 'Geänderte Fassung übernehmen'])(
    'gibt nach «%s» den Fokus ans Textfeld zurück',
    async (choice) => {
      const { user } = renderNote(makeNote())
      vi.mocked(window.api.notes.save).mockResolvedValueOnce({
        ok: false,
        reason: 'conflict',
        note: makeNote({ text: 'KI', rev: 5 })
      })
      const { field, editor } = await textField()
      type(editor, '.')
      await user.click(await screen.findByRole('button', { name: choice }))
      await waitFor(() => expect(field).toHaveFocus())
    }
  )

  it('merkt die Position im Text je Verlaufseintrag und stellt sie wieder her', async () => {
    window.api = createMockApi({ notes: { get: vi.fn().mockResolvedValue(makeNote()) } })
    const positions = new Map([[7, 320]])
    renderWithProviders(
      <PageScrollContext.Provider
        value={{ entryId: 7, anchorId: undefined, element: null, positions }}
      >
        <NotePage noteId="n1" onBack={onBack} onOpenDossier={vi.fn()} />
      </PageScrollContext.Provider>,
      { route: { kind: 'note', noteId: 'n1' } }
    )
    const area = await screen.findByTestId('note-scroll')
    expect(area.scrollTop).toBe(320)
    fireEvent.scroll(area, { target: { scrollTop: 150 } })
    expect(positions.get(7)).toBe(150)
  })

  it.each([
    ['Pseudonymisieren', makeNote()],
    ['Erneut pseudonymisieren', chipNote()]
  ])('zeigt «%s» nur als Symbol mit Name und Tooltip', async (label, note) => {
    renderNote(note)
    const button = await screen.findByRole('button', { name: label })
    expect(button).toHaveAttribute('data-tooltip', label)
    expect(button).toHaveTextContent(/^$/)
    expect(button).not.toHaveAttribute('aria-disabled')
  })

  it('kopiert den Text (AK 7)', async () => {
    const { user } = renderNote(makeNote())
    await user.click(await screen.findByRole('button', { name: 'Text kopieren' }))
    expect(await navigator.clipboard.readText()).toBe('Verlauf Januar\nZweite Zeile')
    expect(await screen.findByText('Text kopiert')).toBeInTheDocument()
  })

  it('löscht nach Rückfrage und nennt das Patientendossier (AK 5)', async () => {
    const { user } = renderNote(makeNote({ dossiers: [makeDossierRef()] }))
    await user.click(await screen.findByRole('button', { name: 'Notiz löschen' }))
    const dialog = screen.getByRole('dialog', { name: 'Notiz löschen?' })
    expect(dialog).toHaveTextContent('Die Notiz wird endgültig gelöscht.')
    expect(dialog).toHaveTextContent('Verschwindet aus dem Patientendossier:')
    const buttons = screen.getAllByRole('button', { name: 'Notiz löschen' })
    await user.click(buttons[buttons.length - 1])
    await waitFor(() => expect(window.api.notes.delete).toHaveBeenCalledWith('n1'))
    expect(onBack).toHaveBeenCalled()
  })

  it('meldet eine Notiz, die es nicht mehr gibt', async () => {
    renderNote(null)
    expect(await screen.findByText('Diese Notiz gibt es nicht mehr.')).toBeInTheDocument()
  })

  it('pseudonymisiert auf Knopfdruck, zeigt Fortschritt und lässt abbrechen (AK 8)', async () => {
    const { user } = renderNote(makeNote({ dossiers: [makeDossierRef()] }))
    expect(
      await screen.findByText(
        'Die KI-Anwendung sieht diese Notiz erst, wenn Sie sie pseudonymisiert haben.'
      )
    ).toBeInTheDocument()
    const button = screen.getByRole('button', { name: 'Pseudonymisieren' })
    expect(button.querySelector('svg.lucide-hat-glasses')).not.toBeNull()
    await user.click(button)
    expect(window.api.notes.pseudonymize).toHaveBeenCalledWith('n1')
    act(() =>
      emitApiEvent(window.api, 'notes.onPseudonymizeState', {
        noteId: 'n1',
        state: 'running',
        progress: 0.42
      })
    )
    expect(screen.getByText('Wird pseudonymisiert … 40 %')).toBeInTheDocument()
    const start = screen.getByRole('button', { name: 'Pseudonymisieren' })
    expect(start).toHaveAttribute('aria-disabled', 'true')
    expect(start).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Abbrechen' }))
    expect(start).toHaveFocus()
    expect(window.api.notes.cancelPseudonymize).toHaveBeenCalledWith('n1')
    act(() =>
      emitApiEvent(window.api, 'notes.onPseudonymizeState', {
        noteId: 'n1',
        state: 'failed',
        progress: 0,
        reason: 'failed'
      })
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Ihr Text ist unverändert.')
    await user.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(window.api.notes.pseudonymize).toHaveBeenCalledTimes(2)
  })

  it('zeigt Platzhalter, kopiert sie und lässt sie zurücknehmen (AK 9)', async () => {
    const { user } = renderNote(chipNote())
    const { field, editor } = await textField()
    expect(editor.isEditable).toBe(true)
    expect(screen.getByRole('tab', { name: /Pseudonymisierungen/ })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Verarbeitung' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Pseudonymisiert kopieren' }))
    expect(await navigator.clipboard.readText()).toBe('[PERSON 1] kommt')

    await user.click(await screen.findByRole('button', { name: /Aktionen verfügbar/ }))
    await user.click(await screen.findByRole('menuitem', { name: /Pseudonym rückgängig machen/ }))
    act(() => editor.view.dom.blur())
    await waitFor(() => expect(field).toHaveTextContent('Anna kommt'))
    await waitFor(() =>
      expect(window.api.notes.save).toHaveBeenCalledWith({
        id: 'n1',
        baseRev: 2,
        entityMap: {},
        document: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Anna kommt' }] }]
        }
      })
    )
  })

  it('ist in der Klartext-Ansicht mit Platzhaltern nur lesbar (PC 1)', async () => {
    const { user } = renderNote(chipNote())
    const { field, editor } = await textField()
    act(() => setViewMode('plain'))
    expect(editor.isEditable).toBe(false)
    expect(field).toHaveTextContent('Anna kommt')
    await user.click(screen.getByRole('button', { name: 'Klartext kopieren' }))
    expect(await navigator.clipboard.readText()).toBe('Anna kommt')
  })

  it('bleibt ohne Platzhalter in der Klartext-Ansicht bearbeitbar', async () => {
    renderNote(makeNote())
    const { editor } = await textField()
    act(() => setViewMode('plain'))
    expect(editor.isEditable).toBe(true)
  })

  it('zeigt das Ergebnis eines Laufs nur, solange es die Notiz beschreibt', async () => {
    renderNote(chipNote())
    await textField()
    const done = (count: number): void =>
      act(() =>
        emitApiEvent(window.api, 'notes.onPseudonymizeState', {
          noteId: 'n1',
          state: 'done',
          progress: 1,
          count,
          added: count
        })
      )
    done(1)
    expect(screen.getByText('1 Stelle pseudonymisiert.')).toBeInTheDocument()
    done(6)
    expect(screen.queryByText('6 Stellen pseudonymisiert.')).toBeNull()
  })

  it.each(['Backspace', 'Delete'])(
    'nimmt mit %s auf einem fokussierten Chip alle gleichen zurück, ohne Namen zu verlieren',
    async (key) => {
      renderNote(chipNote())
      const { field } = await textField()
      const chipButton = await screen.findByRole('button', { name: /Aktionen verfügbar/ })
      fireEvent.keyDown(chipButton, { key })
      await waitFor(() => expect(field).toHaveTextContent('Anna kommt'))
      expect(screen.queryByRole('button', { name: /Aktionen verfügbar/ })).toBeNull()
    }
  )

  it('übernimmt das Ergebnis eines Laufs ohne Hinweis auf eine KI-Anwendung', async () => {
    renderNote(makeNote({ text: 'Anna kommt' }))
    const { field } = await textField()
    vi.mocked(window.api.notes.get).mockResolvedValue(chipNote({ rev: 3 }))
    act(() => emitApiEvent(window.api, 'notes.onChanged', { deletedIds: [] }))
    await waitFor(() => expect(field).toHaveTextContent('Person 1'))
    expect(screen.queryByText('Von einer KI-Anwendung geändert')).toBeNull()
  })

  it('zeigt die erste Zeile als Titel und nennt ungeprüften Text nie pseudonymisiert', async () => {
    renderNote(chipNote({ unchecked: true }))
    await textField()
    const title = screen.getByRole('heading', { name: 'Titel bearbeiten' })
    expect(title).toHaveTextContent('[PERSON 1] kommt')
    expect(screen.getByRole('button', { name: 'Text kopieren' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Kopieroptionen' }))
    expect(screen.getByRole('menuitem', { name: 'Text als Datei kopieren' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Pseudonymisiert/ })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: /Pseudonymisiert/ })).toBeNull()
    act(() => setViewMode('plain'))
    expect(screen.getByRole('heading', { name: 'Anna kommt' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Titel bearbeiten' })).toBeNull()
    expect(
      screen.getByRole('menuitem', { name: 'Klartext als Datei kopieren' })
    ).toBeInTheDocument()
  })

  it('speichert einen eigenen Titel; geleert gilt wieder die erste Zeile', async () => {
    renderNote(makeNote())
    const { editor } = await textField()
    const title = screen.getByRole('heading', { name: 'Titel bearbeiten' })
    expect(title).toHaveTextContent('Verlauf Januar')
    // Blosses Hinein- und Hinausgehen macht die erste Zeile nicht zum Titel
    act(() => title.focus())
    act(() => title.blur())
    expect(window.api.notes.setTitle).not.toHaveBeenCalled()
    act(() => title.focus())
    title.textContent = 'Mein Titel'
    act(() => title.blur())
    expect(window.api.notes.setTitle).toHaveBeenCalledWith('n1', 'Mein Titel')
    type(editor, ' mehr')
    expect(title).toHaveTextContent('Mein Titel')
    act(() => title.focus())
    title.textContent = ''
    act(() => title.blur())
    expect(window.api.notes.setTitle).toHaveBeenLastCalledWith('n1', '')
    await waitFor(() => expect(title).toHaveTextContent('Verlauf Januar'))
  })

  it('sichert den Titel beim Beenden, solange er den Fokus hat', async () => {
    renderNote(makeNote({ title: 'Alt' }))
    await textField()
    const title = screen.getByRole('heading', { name: 'Titel bearbeiten' })
    act(() => title.focus())
    title.textContent = 'Neu'
    await act(() => flushPendingEdits())
    expect(window.api.notes.setTitle).toHaveBeenCalledWith('n1', 'Neu')
  })

  it('behält einen nicht gespeicherten Titel, meldet ihn und versucht es erneut', async () => {
    const { user } = renderNote(makeNote({ title: 'Alt' }))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await textField()
    vi.mocked(window.api.notes.setTitle).mockRejectedValueOnce(new Error('db'))
    const title = screen.getByRole('heading', { name: 'Titel bearbeiten' })
    act(() => title.focus())
    title.textContent = 'Wichtiger Titel'
    act(() => title.blur())
    expect(await screen.findByRole('alert')).toHaveTextContent('nicht gespeichert')
    vi.mocked(window.api.notes.get).mockResolvedValue(makeNote({ title: 'Alt' }))
    await act(async () => {
      emitApiEvent(window.api, 'notes.onChanged', { deletedIds: [] })
    })
    expect(title).toHaveTextContent('Wichtiger Titel')
    await user.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(window.api.notes.setTitle).toHaveBeenLastCalledWith('n1', 'Wichtiger Titel')
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('kopiert die Notiz als Datei in der gewählten Ansicht', async () => {
    renderNote(chipNote())
    await textField()
    chooseCopyOption('Pseudonymisiert als Datei kopieren')
    await waitFor(() => expect(window.api.notes.exportMarkdownFile).toHaveBeenCalled())
    const [noteId, fileName, markdown] = vi.mocked(window.api.notes.exportMarkdownFile).mock
      .calls[0]
    expect(noteId).toBe('n1')
    expect(fileName).toMatch(/^Notiz \d\d\.\d\d\.\d{4} \d\d\.\d\d\.md$/)
    expect(markdown).toContain('Ansicht: pseudonymisiert')
    expect(markdown).toContain('[PERSON 1] kommt')
    expect(markdown).not.toContain('Anna')
    expect(await screen.findByText('Datei in Zwischenablage kopiert')).toBeInTheDocument()
  })

  it('schliesst mit Esc zuerst nichts an der Übersicht daneben und geht zurück', async () => {
    const { user } = renderNote(makeNote())
    const toggle = await screen.findByRole('button', { name: 'Übersicht ein-/ausblenden' })
    await waitFor(() => expect(toggle).toHaveAttribute('aria-pressed', 'true'))
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(window.api.settings.set).toHaveBeenCalledWith('sidePanelOpen', false)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onBack).toHaveBeenCalled()
  })
})
