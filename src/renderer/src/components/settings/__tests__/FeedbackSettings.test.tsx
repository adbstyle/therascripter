import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SettingsHost } from '../SettingsHost'
import SidebarFooter from '../../shell/SidebarFooter'
import { FEEDBACK_EMAIL } from '../../../../../shared/constants/feedback'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { createMockApi } from '../../../test/mockApi'
import { _resetSettingsWindowForTests } from '../../../stores/settingsWindow'
import { _resetFeedbackDraftForTests } from '../../../stores/feedbackDraft'

beforeEach(() => {
  _resetSettingsWindowForTests()
  _resetFeedbackDraftForTests()
  window.api = createMockApi()
  window.api.system.aboutInfo = vi.fn().mockResolvedValue({
    version: '0.13.0',
    osVersion: '26.2',
    chip: 'Apple M3',
    totalMemoryGB: 16
  })
})

async function openFeedback() {
  renderWithProviders(
    <>
      <SidebarFooter />
      <SettingsHost />
    </>
  )
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Feedback senden' }))
  return user
}

const message = (): HTMLElement => screen.getByRole('textbox', { name: 'Nachricht' })
const send = (): HTMLElement => screen.getByRole('button', { name: 'E-Mail vorbereiten' })
const address = new RegExp(FEEDBACK_EMAIL.replace(/\./g, '\\.'))

describe('Einstellungen → Feedback', () => {
  it('öffnet über die Seitenleiste und zeigt die Adresse vorher nirgends', async () => {
    await openFeedback()
    expect(screen.getByRole('heading', { level: 2, name: 'Feedback' })).toBeInTheDocument()
    expect(screen.queryByText(address)).not.toBeInTheDocument()
    expect(
      await screen.findByText('TheraScript 0.13.0 · macOS 26.2 · Apple M3 · 16 GB RAM')
    ).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Technische Angaben mitschicken' })).toBeChecked()
  })

  it('sperrt den Knopf ohne Text und zählt die Zeichen', async () => {
    const user = await openFeedback()
    expect(send()).toBeDisabled()
    await user.type(message(), '   ')
    expect(send()).toBeDisabled()
    await user.type(message(), 'Hallo')
    expect(send()).toBeEnabled()
    const max = (1500).toLocaleString('de-CH')
    expect(screen.getByText(`8 / ${max}`)).toBeInTheDocument()
    expect(message()).toHaveAttribute('maxlength', '1500')
  })

  it('wechselt mit der Art den Platzhalter und übergibt die Auswahl', async () => {
    const user = await openFeedback()
    expect(message()).toHaveAttribute('placeholder', 'Was wollten Sie tun, und was ist passiert?')
    await user.click(screen.getByRole('button', { name: 'Idee' }))
    expect(message()).toHaveAttribute('placeholder', 'Was würde Ihnen die Arbeit erleichtern?')
    await user.click(screen.getByRole('checkbox', { name: 'Technische Angaben mitschicken' }))
    await user.type(message(), 'Mehr davon')
    await user.click(send())
    expect(window.api.feedback.compose).toHaveBeenCalledWith({
      kind: 'idea',
      text: 'Mehr davon',
      includeTechnicalInfo: false
    })
  })

  it('meldet die Übergabe und räumt die Meldung beim Weiterschreiben', async () => {
    const user = await openFeedback()
    await user.type(message(), 'Hallo')
    await user.click(send())

    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent('An Ihr E-Mail-Programm übergeben.')
    expect(status).toHaveTextContent(`Schreiben Sie an ${FEEDBACK_EMAIL}.`)
    expect(message()).toHaveValue('Hallo')

    await user.type(message(), '!')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('holt den Hinweis zur Übergabe ins Bild', async () => {
    const scrollIntoView = vi.fn()
    HTMLElement.prototype.scrollIntoView = scrollIntoView
    try {
      const user = await openFeedback()
      await user.type(message(), 'Hallo')
      await user.click(send())
      await screen.findByRole('status')
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
    } finally {
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView
    }
  })

  it.each([
    ['failed', () => Promise.resolve({ status: 'failed' as const })],
    ['Ablehnung', () => Promise.reject(new Error('kaputt'))]
  ])('nennt die Adresse, wenn kein Mail-Programm öffnet (%s)', async (_name, answer) => {
    window.api.feedback.compose = vi.fn().mockImplementation(answer)
    const user = await openFeedback()
    await user.type(message(), 'Hallo')
    await user.click(send())

    expect(await screen.findByRole('alert')).toHaveTextContent(
      `Es liess sich kein E-Mail-Programm öffnen. Schreiben Sie an ${FEEDBACK_EMAIL}.`
    )
  })

  it('behält den Entwurf über das Schliessen, ohne die alte Meldung', async () => {
    const user = await openFeedback()
    await user.type(message(), 'Entwurf')
    await user.click(send())
    await screen.findByRole('status')

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Feedback senden' }))

    expect(message()).toHaveValue('Entwurf')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('übergibt bei doppeltem Klick nur einmal', async () => {
    let answer: (value: { status: 'handed-over' }) => void = () => {}
    window.api.feedback.compose = vi.fn(
      () => new Promise<{ status: 'handed-over' }>((resolve) => (answer = resolve))
    )
    const user = await openFeedback()
    await user.type(message(), 'Hallo')
    await user.dblClick(send())

    expect(window.api.feedback.compose).toHaveBeenCalledTimes(1)
    expect(send()).toBeDisabled()
    await act(async () => answer({ status: 'handed-over' }))
    expect(send()).toBeEnabled()
  })
})
