import { describe, it, expect, beforeEach } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { FindHost } from '../FindBar'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { createMockApi, emitApiEvent } from '../../../test/mockApi'
import { useNavigation } from '../../../navigation/navigation'

/** Auf der Seite suchen (⌘F). */

function Page({ dialog, extra }: { dialog?: boolean; extra?: boolean }): React.JSX.Element {
  const { navigate } = useNavigation()
  return (
    <>
      <button onClick={() => navigate({ kind: 'dossiers' })}>Weiter</button>
      <main data-page-root>
        <p>Schlaf und Schlaf</p>
        {extra && <p>Noch mehr Schlaf</p>}
      </main>
      {dialog && <div role="dialog" aria-modal="true" />}
      <FindHost />
    </>
  )
}

const command = (): void => act(() => emitApiEvent(window.api, 'nav.onCommand', 'find'))
const input = (): HTMLInputElement => screen.getByRole('textbox', { name: 'Auf der Seite suchen' })
const type = (value: string): boolean => fireEvent.change(input(), { target: { value } })
const status = (): string => screen.getByRole('status').textContent ?? ''

beforeEach(() => {
  window.api = createMockApi()
})

describe('FindBar', () => {
  it('zählt die Treffer und blättert im Kreis', () => {
    renderWithProviders(<Page />)
    command()
    expect(input()).toHaveFocus()
    expect(status()).toBe('')

    type('schlaf')
    expect(status()).toBe('Treffer 1 von 2')
    expect(screen.getByText('1/2')).toBeInTheDocument()
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(status()).toBe('Treffer 2 von 2')
    fireEvent.click(screen.getByRole('button', { name: 'Nächster Treffer' }))
    expect(status()).toBe('Treffer 1 von 2')
    fireEvent.keyDown(input(), { key: 'Enter', shiftKey: true })
    expect(status()).toBe('Treffer 2 von 2')

    type('xyz')
    expect(status()).toBe('Keine Treffer')
    expect(screen.getByRole('button', { name: 'Nächster Treffer' })).toBeDisabled()
  })

  it('schliesst mit Esc, gibt den Fokus zurück und beginnt wieder leer', () => {
    renderWithProviders(<Page />)
    const before = screen.getByRole('button', { name: 'Weiter' })
    before.focus()
    command()
    type('schlaf')
    // false = preventDefault: das Esc des Editors bleibt aus
    expect(fireEvent.keyDown(input(), { key: 'Escape' })).toBe(false)
    expect(screen.queryByRole('search')).not.toBeInTheDocument()
    expect(before).toHaveFocus()

    command()
    expect(input()).toHaveValue('')
  })

  it('schliesst mit Esc aus dem Editor, der die Taste selbst verbraucht', () => {
    renderWithProviders(
      <>
        <Page />
        <div className="ProseMirror" data-testid="editor" onKeyDown={(e) => e.preventDefault()} />
      </>
    )
    command()
    fireEvent.keyDown(screen.getByTestId('editor'), { key: 'Escape' })
    expect(screen.queryByRole('search')).not.toBeInTheDocument()
  })

  it('bleibt unter einem Dialog zu', () => {
    renderWithProviders(<Page dialog />)
    command()
    expect(screen.queryByRole('search')).not.toBeInTheDocument()
  })

  it('schliesst beim Seitenwechsel', () => {
    renderWithProviders(<Page />)
    command()
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }))
    expect(screen.queryByRole('search')).not.toBeInTheDocument()
  })

  it('nimmt geänderten Inhalt auf', async () => {
    const view = renderWithProviders(<Page />)
    command()
    type('schlaf')
    view.rerender(<Page extra />)
    await waitFor(() => expect(status()).toBe('Treffer 1 von 3'))
  })
})
