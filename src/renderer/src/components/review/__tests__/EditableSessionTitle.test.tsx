import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EditableSessionTitle } from '../EditableSessionTitle'
import { createMockApi } from '../../../test/mockApi'
import { flushPendingEdits } from '../../../services/pendingEdits'

describe('EditableSessionTitle — Esc', () => {
  const windowKeydown = vi.fn()

  beforeEach(() => {
    window.api = createMockApi()
    window.addEventListener('keydown', windowKeydown)
  })
  afterEach(() => {
    window.removeEventListener('keydown', windowKeydown)
    windowKeydown.mockReset()
  })

  it('bricht nur die Bearbeitung ab und erreicht den Editor (window) nicht', async () => {
    const user = userEvent.setup()
    render(
      <EditableSessionTitle
        onCommit={(next) => window.api.summary.updateTitle('s1', next)}
        title="Erstgespräch"
        fallback="Ohne Titel"
      />
    )
    const heading = document.querySelector('h2') as HTMLElement
    expect(heading).toHaveTextContent('Erstgespräch')
    await user.click(heading)
    await user.keyboard(' neu')
    windowKeydown.mockReset()

    await user.keyboard('{Escape}')

    expect(windowKeydown).not.toHaveBeenCalled()
    expect(heading).toHaveTextContent('Erstgespräch')
    expect(heading).not.toHaveFocus()
    expect(window.api.summary.updateTitle).not.toHaveBeenCalled()
  })
})

describe('EditableSessionTitle — Änderung von aussen (#263)', () => {
  beforeEach(() => {
    window.api = createMockApi()
  })
  const heading = (): HTMLElement => document.querySelector('h2') as HTMLElement
  const title = (value: string): React.JSX.Element => (
    <EditableSessionTitle
      onCommit={(next) => window.api.summary.updateTitle('s1', next)}
      title={value}
      fallback="Ohne Titel"
    />
  )

  it('mit Fokus ohne Entwurf: nachführen, Verlassen schreibt nichts', async () => {
    const user = userEvent.setup()
    const { rerender } = render(title('Alt'))
    await user.click(heading())
    rerender(title('Neu'))
    expect(heading()).toHaveTextContent('Neu')
    await user.tab()
    expect(window.api.summary.updateTitle).not.toHaveBeenCalled()
  })

  it('ein Entwurf bleibt und gewinnt beim Verlassen', async () => {
    const user = userEvent.setup()
    const { rerender } = render(title('Alt'))
    await user.click(heading())
    heading().textContent = 'Entwurf'
    rerender(title('Neu'))
    expect(heading()).toHaveTextContent('Entwurf')
    await user.tab()
    expect(window.api.summary.updateTitle).toHaveBeenCalledWith('s1', 'Entwurf')
  })
})

describe('EditableSessionTitle — Flush bei fokussiertem Feld', () => {
  const onCommit = vi.fn()
  beforeEach(() => {
    onCommit.mockReset().mockResolvedValue(undefined)
  })
  const heading = (): HTMLElement => document.querySelector('h2') as HTMLElement
  const view = (title: string, emptyTitle?: string): React.JSX.Element => (
    <EditableSessionTitle
      onCommit={onCommit}
      title={title}
      emptyTitle={emptyTitle}
      fallback="Ohne Titel"
    />
  )
  /** Flush samt Echo: der Aufrufer reicht den gesicherten Stand als Titel zurück. */
  const flush = async (rerender: (ui: React.JSX.Element) => void, ui: React.JSX.Element) => {
    await act(() => flushPendingEdits())
    rerender(ui)
  }

  it('sichert nur: Feld und Cursor bleiben, Weitertippen stimmt', async () => {
    const { rerender } = render(view('Alt'))
    act(() => heading().focus())
    heading().textContent = 'Alter Ti '
    const node = heading().firstChild
    await flush(rerender, view('Alter Ti'))
    expect(onCommit).toHaveBeenLastCalledWith('Alter Ti')
    expect(heading().firstChild).toBe(node)
    expect(heading().textContent).toBe('Alter Ti ')
    heading().textContent = 'Alter Titel'
    act(() => heading().blur())
    expect(onCommit).toHaveBeenLastCalledWith('Alter Titel')
  })

  it('Esc nach einem Flush stellt den ursprünglichen Titel wieder her', async () => {
    const user = userEvent.setup()
    const { rerender } = render(view('Alt'))
    act(() => heading().focus())
    heading().textContent = 'Halb'
    await flush(rerender, view('Halb'))
    await user.keyboard('{Escape}')
    expect(heading()).toHaveTextContent('Alt')
    expect(onCommit).toHaveBeenLastCalledWith('Alt')
  })

  it('geleertes Feld wird beim Flush nicht mit der ersten Zeile gefüllt', async () => {
    const { rerender } = render(view('Mein', 'Erste Zeile'))
    act(() => heading().focus())
    heading().textContent = ''
    await flush(rerender, view('Erste Zeile', 'Erste Zeile'))
    expect(onCommit).toHaveBeenLastCalledWith('')
    expect(heading().textContent).toBe('')
    heading().textContent = 'Neu'
    act(() => heading().blur())
    expect(onCommit).toHaveBeenLastCalledWith('Neu')
  })

  it('Esc auf der abgeleiteten Zeile macht sie nach einem Flush nicht zum Titel', async () => {
    const user = userEvent.setup()
    const { rerender } = render(view('Erste Zeile', 'Erste Zeile'))
    act(() => heading().focus())
    heading().textContent = 'Halb'
    await flush(rerender, view('Halb', 'Erste Zeile'))
    await user.keyboard('{Escape}')
    expect(onCommit).toHaveBeenLastCalledWith('')
  })
})
