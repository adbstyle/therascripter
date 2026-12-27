import { act, cleanup, fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RouteView from '../../components/shell/RouteView'
import { SearchHost } from '../../components/search/SearchHost'
import { renderWithProviders } from '../../test/renderWithProviders'
import { createMockApi, emitApiEvent } from '../../test/mockApi'
import { makeLiteratureText, makeWork } from '../../test/literatureFixtures'
import { semanticNotice } from '../../utils/searchNotice'
import { useNavigation } from '../../navigation/navigation'
import {
  _resetSearchSessionForTests,
  getSearchEntry,
  mergeSemanticResult
} from '../../stores/searchSession'
import {
  answer,
  literature,
  literatureHit,
  makeLiteratureResult
} from '../../components/search/__tests__/searchFixtures'
import type { LiteratureSearchResults, SearchQueryInput } from '../../../../shared/types/Search'
import type { Route } from '../../navigation/routes'

/** #282 — Suche in der Fachliteratur: Bibliothek, einzelnes Werk, Rücksprung. */

function Probe(): React.JSX.Element {
  const { route, back } = useNavigation()
  return (
    <>
      <p data-testid="route">{JSON.stringify(route)}</p>
      <button onClick={() => back()}>Zurück</button>
    </>
  )
}

const route = (): Route => JSON.parse(screen.getByTestId('route').textContent ?? '') as Route

function setup(results: LiteratureSearchResults, start: Route = { kind: 'literatureSearch' }) {
  const query = vi
    .fn()
    .mockImplementation(async (input: SearchQueryInput) =>
      answer(input.requestId, { literature: results })
    )
  window.api = createMockApi({
    search: { query },
    literature: {
      get: vi.fn().mockResolvedValue(makeWork()),
      text: vi.fn().mockResolvedValue(makeLiteratureText(['Die Exposition wirkt bei Angst.']))
    }
  })
  renderWithProviders(
    <>
      <SearchHost />
      <RouteView />
      <Probe />
    </>,
    { route: start }
  )
  return { query }
}

async function type(text: string, name = 'Thema, Begriff, Titel oder Autor'): Promise<void> {
  fireEvent.change(await screen.findByRole('combobox', { name }), { target: { value: text } })
}

beforeEach(() => _resetSearchSessionForTests())

afterEach(() => {
  cleanup()
  _resetSearchSessionForTests()
})

describe('Suche in der Fachliteratur (#282)', () => {
  it('zeigt in der Bibliothek je Werk Kopf und Textstellen, Titeltreffer markiert', async () => {
    const results = literature([
      makeLiteratureResult('w1'),
      makeLiteratureResult('w2', {
        title: 'Angst verstehen',
        readability: 'none',
        hits: [
          literatureHit({
            field: 'title',
            focus: undefined,
            snippet: {
              text: 'Angst verstehen',
              marks: [{ start: 0, end: 5 }],
              truncatedStart: false,
              truncatedEnd: false
            }
          })
        ]
      })
    ])
    const { query } = setup(results)

    await type('angst')

    expect(await screen.findByText('1 Textstelle in 1 Werk')).toBeInTheDocument()
    expect(query.mock.calls[0][0].scope).toEqual({ kind: 'library' })
    expect(window.api.search.open).toHaveBeenCalledWith({ scope: { kind: 'library' } })
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(3)
    expect(options[2]).toHaveTextContent('Nicht lesbar – nur Titel und Autor durchsucht')
    expect(within(options[2]).getByText('Angst').tagName).toBe('MARK')
    expect(within(options[1]).getByText('Exposition').tagName).toBe('MARK')
  })

  it('öffnet eine Textstelle im Werk und führt mit «Zurück» zur selben Suche', async () => {
    const user = userEvent.setup()
    const { query } = setup(literature([makeLiteratureResult('w1')]))
    await type('exposition')
    await screen.findByText('1 Textstelle in 1 Werk')

    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}')

    expect(await screen.findByRole('region', { name: 'Text des Werks' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Zurück' }))

    expect(await screen.findByRole('combobox')).toHaveValue('exposition')
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true')
    expect(query).toHaveBeenCalledTimes(1)
  })

  it('öffnet mit dem Kopf das Werk ohne Fundstelle', async () => {
    const user = userEvent.setup()
    setup(literature([makeLiteratureResult('w1')]))
    await type('exposition')

    await user.click(await screen.findByText('Werk w1'))

    expect(route()).toEqual({ kind: 'literatureWork', workId: 'w1' })
  })

  it('wechselt vom Werk zur Bibliothek und nimmt die Anfrage mit', async () => {
    const user = userEvent.setup()
    const { query } = setup(literature([makeLiteratureResult('w1')]), {
      kind: 'literatureSearch',
      workId: 'w1'
    })
    await type('exposition', 'Thema oder Begriff')
    expect(await screen.findByText('1 Textstelle')).toBeInTheDocument()
    expect(screen.getAllByRole('option')).toHaveLength(1)

    await user.click(await screen.findByRole('radio', { name: 'Ganze Bibliothek' }))

    expect(route()).toEqual({ kind: 'literatureSearch', fromWorkId: 'w1' })
    expect(await screen.findByText('1 Textstelle in 1 Werk')).toBeInTheDocument()
    expect(screen.getByRole('combobox')).toHaveValue('exposition')
    expect(query.mock.calls.at(-1)?.[0].scope).toEqual({ kind: 'library' })
    expect(screen.getByRole('radio', { name: 'Dieses Werk' })).not.toBeChecked()
  })

  it('bietet im Werk ohne Treffer die ganze Bibliothek an', async () => {
    const user = userEvent.setup()
    setup(literature([], { total: 1 }), { kind: 'literatureSearch', workId: 'w1' })
    await type('nichts', 'Thema oder Begriff')

    expect(await screen.findByText('Keine Textstelle gefunden.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'In der ganzen Bibliothek suchen' }))

    expect(route()).toEqual({ kind: 'literatureSearch', fromWorkId: 'w1' })
  })

  it('nennt, was in den Treffern fehlt, und sucht auf Wunsch erneut', async () => {
    const user = userEvent.setup()
    const { query } = setup(literature([], { total: 4, pending: 2, partial: 1 }))
    await type('angst')

    expect(await screen.findByText('Bisher keine Textstelle gefunden.')).toBeInTheDocument()
    const notice = screen.getByRole('note', { name: 'Unvollständige Treffer' })
    expect(notice).toHaveTextContent('2 Werke werden noch aufbereitet')
    expect(notice).toHaveTextContent('1 Werk ist nicht oder nur teilweise lesbar.')

    await user.click(screen.getByRole('button', { name: 'Erneut suchen' }))

    expect(query).toHaveBeenCalledTimes(2)
  })

  it('spricht im Werk in der Einzahl', async () => {
    setup(literature([], { total: 1, pending: 1 }), { kind: 'literatureSearch', workId: 'w1' })
    await type('angst', 'Thema oder Begriff')

    expect(
      await screen.findByText('Dieses Werk wird noch aufbereitet. Es fehlen noch Textstellen.')
    ).toBeInTheDocument()
  })

  it('entfernt gelöschte Werke aus den gemerkten Treffern', async () => {
    setup(literature([makeLiteratureResult('w1'), makeLiteratureResult('w2')]))
    await type('angst')
    await screen.findByText('2 Textstellen in 2 Werken')

    await act(async () => emitApiEvent(window.api, 'literature.onChanged', { deletedIds: ['w1'] }))

    expect(screen.queryByText('Werk w1')).not.toBeInTheDocument()
    expect(getSearchEntry('library').result?.literature?.works.map((w) => w.id)).toEqual(['w2'])
  })

  it('behält die Reihenfolge der Werke, wenn Treffer nach Bedeutung nachkommen', () => {
    const shown = answer(1, {
      literature: literature([makeLiteratureResult('w1'), makeLiteratureResult('w2')])
    })
    const next = answer(1, {
      literature: literature([
        makeLiteratureResult('w3'),
        makeLiteratureResult('w2'),
        makeLiteratureResult('w1')
      ])
    })

    const merged = mergeSemanticResult(shown, next, true)

    expect(merged.literature?.works.map((w) => w.id)).toEqual(['w1', 'w2', 'w3'])
  })
})

describe('semanticNotice in der Fachliteratur', () => {
  const availability = { model: { status: 'ready' }, semantic: 'unavailable-processing' } as const

  it('nennt Titel und Autoren statt Klarnamen und Dossiers', () => {
    expect(semanticNotice(availability, null, 'library')?.text).toBe(
      'Die Suche nach Bedeutung ist möglich, sobald die Verarbeitung beendet ist. Genaue Begriffe, Titel und Autoren finden Sie schon jetzt.'
    )
    expect(semanticNotice(availability, null, 'dossier')?.text).toContain('Klarnamen')
  })
})
