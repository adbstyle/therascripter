import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import LiteratureWorkPage from '../LiteratureWorkPage'
import { useNavigation } from '../../navigation/navigation'
import { flushPendingEdits } from '../../services/pendingEdits'
import { createMockApi, emitApiEvent } from '../../test/mockApi'
import type { MockApiOverrides } from '../../test/mockApi'
import { makeLiteratureText, makeWork } from '../../test/literatureFixtures'
import { renderWithProviders } from '../../test/renderWithProviders'
import type { LiteratureFocus, LiteratureListItem } from '../../../../shared/types/Literature'

function Probe(): React.JSX.Element {
  const { route } = useNavigation()
  return <output data-testid="route">{JSON.stringify(route)}</output>
}

const route = (): unknown => JSON.parse(screen.getByTestId('route').textContent ?? '')

function setup(
  work: LiteratureListItem | null = makeWork(),
  literature: MockApiOverrides['literature'] = {}
) {
  window.api = createMockApi({
    literature: {
      get: vi.fn().mockResolvedValue(work),
      text: vi.fn().mockResolvedValue(makeLiteratureText(['Erster Absatz.\n<b>fett</b>'])),
      ...literature
    }
  })
  return renderWithProviders(
    <>
      <LiteratureWorkPage workId="w1" />
      <Probe />
    </>,
    { route: { kind: 'literatureWork', workId: 'w1' } }
  )
}

const reader = (): Promise<HTMLElement> => screen.findByRole('region', { name: 'Text des Werks' })
const button = (name: string): HTMLElement => screen.getByRole('button', { name })
const author = (): HTMLElement => screen.getByRole('textbox', { name: 'Autor' })
const year = (): HTMLElement => screen.getByRole('textbox', { name: 'Jahr' })

afterEach(() => vi.useRealTimers())

describe('LiteratureWorkPage', () => {
  it('zeigt den Text als reinen Text', async () => {
    setup()

    const text = await reader()
    expect(within(text).getByText('Erster Absatz.')).toBeInTheDocument()
    expect(within(text).getByText('<b>fett</b>')).toBeInTheDocument()
    expect(text.querySelector('b')).toBeNull()
  })

  it('kopiert den ganzen Text und nennt fehlende Seiten', async () => {
    const user = userEvent.setup()
    const write = vi.spyOn(navigator.clipboard, 'writeText')
    setup(makeWork({ readability: 'partial', textlessCount: 1, partCount: 3 }), {
      text: vi.fn().mockResolvedValue(makeLiteratureText(['Eins.', '', 'Drei.']))
    })
    await reader()

    expect(screen.getByRole('note')).toHaveTextContent(
      'An dieser Stelle fehlt der Text von 1 Seite.'
    )
    expect(screen.getByText(/1 von 3 Seiten ist ohne Text/)).toBeInTheDocument()
    await user.click(button('Ganzen Text kopieren'))

    expect(write).toHaveBeenCalledWith('Eins.\n\nDrei.')
    expect(await screen.findByText('Text kopiert. 1 Seite ohne Text fehlt darin.')).toBeVisible()
  })

  it.each([
    ['waiting', { state: 'waiting', waitingFor: 'queue', done: 0, total: 0 } as const, null],
    ['failed', { state: 'failed', reason: 'damaged' } as const, 'none' as const],
    ['none', { state: 'ready' } as const, 'none' as const]
  ])('bietet ohne Text (%s) nur das Original an', async (_name, processing, readability) => {
    const user = userEvent.setup()
    setup(makeWork({ processing, readability, textGen: processing.state === 'ready' ? 1 : 0 }), {
      text: vi.fn().mockResolvedValue(makeLiteratureText(['']))
    })

    const buttons = await screen.findAllByRole('button', { name: 'Original öffnen' })
    expect(screen.queryByRole('button', { name: 'Ganzen Text kopieren' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Im Werk suchen' })).toBeNull()
    await user.click(buttons[buttons.length - 1])

    expect(window.api.literature.openOriginal).toHaveBeenCalledWith('w1')
  })

  it.each([
    ['nicht lesbar', makeWork({ readability: 'none' })],
    [
      'gescheitert',
      makeWork({
        processing: { state: 'failed', reason: 'damaged' },
        textGen: 0,
        readability: null
      })
    ]
  ])('startet die Texterkennung neu, auch im Text eines Werks (%s)', async (_name, work) => {
    const user = userEvent.setup()
    setup(work, { text: vi.fn().mockResolvedValue(makeLiteratureText([''])) })

    // Einmal im Text, einmal im Tab «Angaben»
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: 'Texterkennung neu starten' })).toHaveLength(2)
    )
    await user.click(screen.getAllByRole('button', { name: 'Texterkennung neu starten' })[0])
    await user.click(screen.getByRole('button', { name: 'Neu starten' }))

    expect(window.api.literature.restartOcr).toHaveBeenCalledWith('w1')
  })

  it.each([
    ['file-missing', /Die Originaldatei fehlt/],
    ['no-app', /kein Programm für diese Datei/]
  ])('meldet beim Öffnen «%s»', async (reason, message) => {
    const user = userEvent.setup()
    setup(makeWork(), { openOriginal: vi.fn().mockResolvedValue({ ok: false, reason }) })
    await reader()

    await user.click(button('Original öffnen'))

    expect(await screen.findByText(message)).toBeInTheDocument()
  })

  it('speichert Autor und Jahr entprellt, ein ungültiges Jahr nie', async () => {
    setup()
    await reader()
    vi.useFakeTimers()

    fireEvent.change(author(), { target: { value: 'Meier' } })
    fireEvent.change(year(), { target: { value: '19' } })
    expect(window.api.literature.update).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(500))

    expect(window.api.literature.update).toHaveBeenCalledTimes(1)
    expect(window.api.literature.update).toHaveBeenCalledWith('w1', { author: 'Meier' })
    expect(year()).toHaveAttribute('aria-invalid', 'true')

    fireEvent.change(year(), { target: { value: '' } })
    await act(async () => {
      fireEvent.blur(year())
    })
    expect(window.api.literature.update).toHaveBeenLastCalledWith('w1', { year: null })
  })

  it('behält die Eingabe und speichert beim Beenden der App', async () => {
    const user = userEvent.setup()
    setup()
    await reader()

    await user.clear(year())
    await user.type(year(), '2001')
    await act(() => flushPendingEdits())

    expect(window.api.literature.update).toHaveBeenCalledWith('w1', { year: 2001 })
    act(() => emitApiEvent(window.api, 'literature.onChanged', { deletedIds: [] }))
    await waitFor(() => expect(window.api.literature.get).toHaveBeenCalledTimes(2))
    expect(year()).toHaveValue('2001')
  })

  it('speichert beim Verlassen der Seite, nach dem Entfernen nicht mehr', async () => {
    const first = setup()
    await reader()
    fireEvent.change(author(), { target: { value: 'Meier' } })
    await act(async () => first.unmount())
    expect(window.api.literature.update).toHaveBeenCalledWith('w1', { author: 'Meier' })

    const second = setup()
    await reader()
    fireEvent.change(author(), { target: { value: 'Huber' } })
    act(() => emitApiEvent(window.api, 'literature.onChanged', { deletedIds: ['w1'] }))
    await act(async () => second.unmount())
    expect(window.api.literature.update).not.toHaveBeenCalled()
  })

  it('zeigt Ungespeichertes auch bei ausgeblendeter Leiste (#290 PC 5)', async () => {
    const user = userEvent.setup()
    setup()
    await reader()
    const toggle = screen.getByRole('button', { name: 'Übersicht ein-/ausblenden' })
    const notice = 'Autor und Jahr sind nicht gespeichert.'

    await user.clear(year())
    await user.type(year(), '201')
    await user.click(toggle)

    expect(await screen.findByText(notice)).toBeInTheDocument()
    expect(
      screen.getByRole('tab', { name: /Angaben \(Nicht gespeichert\)/, hidden: true })
    ).toBeInTheDocument()
    await user.click(button('Angaben anzeigen'))
    expect(screen.queryByText(notice)).toBeNull()
    expect(year()).toHaveValue('201')
  })

  it('behält den Fehler eines Felds, wenn das andere gespeichert wird', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const update = vi.fn().mockImplementation(async (_id: string, patch: object) => {
      if ('author' in patch) throw new Error('x')
    })
    setup(makeWork({ author: 'Alt' }), { update })
    await reader()
    const message = 'Die Angaben sind noch nicht gespeichert.'
    const enter = async (field: HTMLElement, value: string): Promise<void> => {
      await act(async () => {
        fireEvent.change(field, { target: { value } })
        fireEvent.blur(field)
      })
    }

    await enter(author(), 'Meier')
    await enter(year(), '2001')
    expect(update).toHaveBeenLastCalledWith('w1', { year: 2001 })
    expect(screen.getByText(message)).toBeInTheDocument()

    await enter(author(), 'Alt')
    expect(screen.queryByText(message)).toBeNull()
  })

  it('zeigt behaltenen kurzen Text eines nicht lesbaren Werks (D14)', async () => {
    setup(makeWork({ readability: 'none', textlessCount: 1, partCount: 1 }), {
      text: vi.fn().mockResolvedValue({
        ...makeLiteratureText(['Titelblatt']),
        parts: makeLiteratureText(['Titelblatt']).parts.map((part) => ({ ...part, missing: true }))
      })
    })

    expect(within(await reader()).getByText('Titelblatt')).toBeInTheDocument()
    expect(screen.getByText(/nur bruchstückhaft lesbar/)).toBeInTheDocument()
    expect(screen.queryByText('Dieses Werk enthält keinen lesbaren Text.')).toBeNull()
  })

  it('speichert den Titel', async () => {
    setup()
    await reader()
    const title = screen.getByRole('heading', { name: 'Titel bearbeiten' })

    title.focus()
    title.textContent = 'Neuer Titel'
    await act(async () => {
      fireEvent.blur(title)
    })

    expect(window.api.literature.update).toHaveBeenCalledWith('w1', { title: 'Neuer Titel' })
  })

  it('führt von «Autor und Jahr ergänzen» ins Autorfeld', async () => {
    const user = userEvent.setup()
    setup(makeWork({ author: '', year: null }))
    await reader()

    await user.click(button('Autor und Jahr ergänzen'))

    await waitFor(() => expect(author()).toHaveFocus())
  })

  it('entfernt das Werk erst nach Bestätigung und verlässt die Seite', async () => {
    const user = userEvent.setup()
    setup(makeWork(), {
      delete: vi.fn().mockImplementation(async () => {
        emitApiEvent(window.api, 'literature.onChanged', { deletedIds: ['w1'] })
        return { ok: true }
      })
    })
    await reader()

    await user.click(button('Werk entfernen'))
    const dialog = screen.getByRole('dialog', { name: 'Werk entfernen?' })
    expect(dialog).toHaveTextContent('Verknüpfungen')
    expect(window.api.literature.delete).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Entfernen' }))

    expect(window.api.literature.delete).toHaveBeenCalledWith('w1')
    await waitFor(() => expect(route()).toEqual({ kind: 'literature' }))
  })

  it('lässt den Dialog nach einem Fehlschlag offen', async () => {
    const user = userEvent.setup()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    setup(makeWork(), { delete: vi.fn().mockRejectedValue(new Error('x')) })
    await reader()

    await user.click(button('Werk entfernen'))
    await user.click(button('Entfernen'))

    expect(await screen.findByText(/konnte nicht entfernt werden/)).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Werk entfernen?' })).toBeInTheDocument()
  })

  it('sagt, wenn es das Werk nicht mehr gibt', async () => {
    const user = userEvent.setup()
    setup(null)

    expect(await screen.findByText('Dieses Werk gibt es nicht mehr.')).toBeInTheDocument()
    await user.click(button('Zur Fachliteratur'))

    expect(route()).toEqual({ kind: 'literature' })
  })
})

describe('LiteratureWorkPage: Sprung zur Fundstelle (#282)', () => {
  const focus = (over: Partial<LiteratureFocus> = {}): LiteratureFocus => ({
    passage: { gen: 1, part: 1, start: 0, end: 25 },
    marks: [{ start: 4, end: 14 }],
    snippet: 'Exposition wirkt bei Angst',
    ...over
  })

  function open(target: LiteratureFocus, texts: string[], gen = 1) {
    const consumed = vi.fn()
    window.api = createMockApi({
      literature: {
        get: vi.fn().mockResolvedValue(makeWork({ textGen: gen })),
        text: vi.fn().mockResolvedValue(makeLiteratureText(texts, { gen }))
      }
    })
    renderWithProviders(
      <LiteratureWorkPage workId="w1" focus={target} onFocusConsumed={consumed} />,
      { route: { kind: 'literatureWork', workId: 'w1' } }
    )
    return consumed
  }

  const marks = (): (string | null)[] =>
    Array.from(document.querySelectorAll('mark.search-hit-term'), (m) => m.textContent)

  it('markiert die Wörter, sagt die Stelle an und vergisst sie beim Scrollen', async () => {
    const consumed = open(focus(), ['Vorwort.', 'Die Exposition wirkt.'])

    await waitFor(() => expect(marks()).toEqual(['Exposition']))
    expect(screen.getByText(/^Textstelle gefunden: Exposition wirkt/)).toBeInTheDocument()
    expect(consumed).toHaveBeenCalledTimes(1)
    expect(await reader()).toHaveFocus()

    fireEvent.wheel(await reader())
    expect(marks()).toEqual([])
  })

  it('hinterlegt bei Treffern nach Bedeutung den Absatz mit einem Balken', async () => {
    open(focus({ marks: [] }), ['Vorwort.', 'Die Exposition wirkt.'])

    await waitFor(() =>
      expect(screen.getByText('Die Exposition wirkt.')).toHaveClass('search-hit-paragraph-semantic')
    )
    expect(screen.getByText('Vorwort.')).not.toHaveClass('search-hit-paragraph-semantic')
  })

  it.each([
    ['in derselben Seite', ['Vorwort.', 'Neu davor. Die Exposition wirkt bei Angst.']],
    ['auf einer anderen Seite', ['Die Exposition wirkt bei Angst.', 'Anderes.']]
  ])('findet die Stelle nach neuer Texterkennung %s wieder', async (_name, texts) => {
    open(focus(), texts, 2)

    await waitFor(() => expect(marks()).toEqual(['Exposition']))
  })

  it('meldet eine verschwundene Stelle', async () => {
    const consumed = open(focus(), ['Ganz anderer Text.'], 2)

    expect(
      await screen.findByText('Diese Textstelle gibt es im aktuellen Text nicht mehr.')
    ).toBeInTheDocument()
    expect(marks()).toEqual([])
    expect(consumed).toHaveBeenCalled()
  })
})

describe('LiteratureWorkPage: E-Book (#286)', () => {
  const book = makeWork({ format: 'epub', partCount: 4 })
  const text = makeLiteratureText(['Kapitel eins', 'Anfang.\nMitte.', '', 'Ende.'], {
    toc: [
      { level: 1, title: 'Eins', part: 0, para: 0 },
      { level: 2, title: 'Die Mitte', part: 1, para: 1 },
      { level: 1, title: 'Bildteil', part: 2, para: 0 }
    ]
  })
  const openBook = (work = book): void => {
    setup(work, { text: vi.fn().mockResolvedValue(text) })
  }

  it('beginnt mit dem Inhalt und springt zum Absatz', async () => {
    const user = userEvent.setup()
    openBook()
    await reader()

    expect(screen.getByRole('tab', { name: 'Inhalt' })).toHaveAttribute('aria-selected', 'true')
    await user.click(button('Die Mitte'))

    expect(screen.getByText('Mitte.')).toHaveFocus()
    expect(route()).toEqual({ kind: 'literatureWork', workId: 'w1' })
  })

  it('springt bei einem Ziel ohne Text zur nächsten Stelle', async () => {
    const user = userEvent.setup()
    openBook()
    await reader()

    await user.click(button('Bildteil'))

    expect(screen.getByRole('note')).toHaveFocus()
  })

  it('hat ohne Inhaltsverzeichnis keinen Tab «Inhalt»', async () => {
    setup()
    await reader()

    expect(screen.queryByRole('tab', { name: 'Inhalt' })).toBeNull()
    expect(screen.getByRole('tab', { name: 'Angaben' })).toHaveAttribute('aria-selected', 'true')
  })

  it('zeigt den Inhalt eines PDF und springt auf eine Seite ohne Text (#303)', async () => {
    const user = userEvent.setup()
    setup(makeWork({ hasToc: true, readability: 'partial', textlessCount: 1 }), {
      text: vi.fn().mockResolvedValue(
        makeLiteratureText(['Anfang.', '', 'Ende.'], {
          toc: [
            { level: 1, title: 'Bildseite', part: 1, para: 0 },
            { level: 1, title: 'Schluss', part: 2, para: 0 }
          ]
        })
      )
    })
    await reader()

    await user.click(button('Schluss'))
    expect(screen.getByText('Ende.')).toHaveFocus()
    await user.click(button('Bildseite'))
    expect(screen.getByRole('note')).toHaveFocus()
  })

  it('nimmt ein nachgetragenes Verzeichnis auf, ohne die Leseseite zu bewegen (#303)', async () => {
    const before = makeLiteratureText(['Anfang.', 'Ende.'])
    const toc = [{ level: 1, title: 'Schluss', part: 1, para: 0 }]
    setup(makeWork(), {
      text: vi
        .fn()
        .mockResolvedValueOnce(before)
        .mockResolvedValue({ ...before, toc })
    })
    const region = await reader()
    const paragraph = screen.getByText('Ende.')
    region.scrollTop = 120
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect')

    vi.mocked(window.api.literature.get).mockResolvedValue(makeWork({ hasToc: true }))
    act(() => emitApiEvent(window.api, 'literature.onChanged', { deletedIds: [] }))

    expect(await screen.findByRole('tab', { name: 'Inhalt' })).toBeInTheDocument()
    expect(window.api.literature.text).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Ende.')).toBe(paragraph)
    expect(region.scrollTop).toBe(120)
    expect(rect).not.toHaveBeenCalled()
    rect.mockRestore()
  })

  it.each([
    [1, '1 von 4 Abschnitten ist ohne Text, zum Beispiel weil er nur Bilder enthält.'],
    [2, '2 von 4 Abschnitten sind ohne Text, zum Beispiel weil sie nur Bilder enthalten.']
  ])('nennt %i Abschnitte ohne Text', async (textlessCount, notice) => {
    openBook({ ...book, readability: 'partial', textlessCount })
    await reader()

    expect(screen.getByText(notice, { normalizer: (s) => s.replace(/\s+/g, ' ') })).toBeVisible()
  })

  it('weist auf die Kopie in Bücher hin und bietet keine Texterkennung an', async () => {
    const user = userEvent.setup()
    openBook()
    await reader()

    await user.click(screen.getByRole('tab', { name: 'Angaben' }))
    expect(screen.getByText(/in der App Bücher öffnen/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Texterkennung neu starten' })).toBeNull()

    await user.click(button('Werk entfernen'))
    expect(screen.getByRole('dialog', { name: 'Werk entfernen?' })).toHaveTextContent(
      'bleibt die Kopie dort bestehen.'
    )
  })
})

describe('LiteratureWorkPage: Verknüpfungen (#279)', () => {
  it.each(['sessions.onChanged', 'dossiers.onChanged'] as const)(
    'lädt das Werk neu bei %s',
    async (event) => {
      setup()
      await reader()
      const before = vi.mocked(window.api.literature.get).mock.calls.length

      act(() => emitApiEvent(window.api, event, { deletedIds: [] }))

      await waitFor(() =>
        expect(vi.mocked(window.api.literature.get).mock.calls.length).toBeGreaterThan(before)
      )
    }
  )

  it('öffnet mit tab «links» die Verknüpfungen, auch bei ausgeblendeter Leiste', async () => {
    window.api = createMockApi({
      settings: { get: vi.fn().mockResolvedValue(false) },
      literature: { get: vi.fn().mockResolvedValue(makeWork()) }
    })
    renderWithProviders(<LiteratureWorkPage workId="w1" tab="links" />)

    expect(await screen.findByRole('tab', { name: 'Verknüpfungen' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(window.api.settings.set).not.toHaveBeenCalled()
  })
})
