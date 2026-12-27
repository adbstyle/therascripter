import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RestartOcrButton } from '../RestartOcrButton'
import { RestartOcrDialog } from '../RestartOcrDialog'
import { createMockApi } from '../../../test/mockApi'
import { makeWork } from '../../../test/literatureFixtures'
import { renderWithProviders } from '../../../test/renderWithProviders'
import type { LiteratureListItem } from '../../../../../shared/types/Literature'

function setup(work: LiteratureListItem = makeWork({ partCount: 480 })) {
  window.api = createMockApi()
  const onClose = vi.fn()
  renderWithProviders(<RestartOcrDialog work={work} onClose={onClose} />)
  return { onClose }
}

const button = (name: string): HTMLElement => screen.getByRole('button', { name })

describe('RestartOcrDialog (#285)', () => {
  it('warnt, nennt was bleibt, und steht auf «Abbrechen»', () => {
    setup()

    const dialog = screen.getByRole('dialog', { name: 'Texterkennung neu starten?' })
    expect(dialog).toHaveTextContent('den Text aller 480 Seiten neu')
    expect(dialog).toHaveTextContent('Sie können ihn nicht zurückholen.')
    expect(dialog).toHaveTextContent('bleibt der bisherige Text lesbar')
    expect(dialog).toHaveTextContent(
      'Erhalten bleiben: Titel, Autor, Jahr, Verknüpfungen und Originaldatei.'
    )
    expect(button('Abbrechen')).toHaveFocus()
  })

  it('nennt ohne Text weder eine Seitenzahl noch den bisherigen Text', () => {
    setup(makeWork({ partCount: 0, wordCount: 0, textGen: 0 }))

    expect(screen.getByRole('dialog')).toHaveTextContent('den Text aller Seiten neu')
    expect(screen.getByRole('dialog')).not.toHaveTextContent('bleibt der bisherige Text lesbar')
  })

  it('startet mit «Neu starten» und schliesst', async () => {
    const user = userEvent.setup()
    const { onClose } = setup()

    await user.click(button('Neu starten'))

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(window.api.literature.restartOcr).toHaveBeenCalledWith('w1')
  })

  it('tut mit Esc nichts am Werk', async () => {
    const user = userEvent.setup()
    const { onClose } = setup()

    await user.keyboard('{Escape}')

    expect(onClose).toHaveBeenCalled()
    expect(window.api.literature.restartOcr).not.toHaveBeenCalled()
  })

  it('bleibt nach einem Fehler offen und meldet ihn', async () => {
    const user = userEvent.setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { onClose } = setup()
    vi.mocked(window.api.literature.restartOcr).mockRejectedValue(new Error('kaputt'))

    await user.click(button('Neu starten'))

    expect(await screen.findByText(/konnte nicht neu gestartet werden/)).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('RestartOcrButton', () => {
  const show = (work: LiteratureListItem) => {
    const onClick = vi.fn()
    renderWithProviders(<RestartOcrButton work={work} className="" onClick={onClick} />)
    return onClick
  }

  it('fehlt bei EPUB', () => {
    window.api = createMockApi()
    show(makeWork({ format: 'epub' }))

    expect(screen.queryByRole('button', { name: 'Texterkennung neu starten' })).toBeNull()
  })

  it.each([
    ['waiting', { state: 'waiting', waitingFor: 'queue', done: 0, total: 0 } as const],
    ['running', { state: 'running', phase: 'ocr', done: 1, total: 3 } as const]
  ])('ist gesperrt, solange das Werk verarbeitet wird (%s)', async (_name, processing) => {
    window.api = createMockApi()
    const onClick = show(makeWork({ processing }))

    const restart = button('Texterkennung neu starten')
    expect(restart).toHaveAttribute('aria-disabled', 'true')
    await userEvent.setup().click(restart)
    expect(onClick).not.toHaveBeenCalled()
  })
})
