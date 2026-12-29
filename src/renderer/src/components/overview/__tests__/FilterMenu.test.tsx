import { useState } from 'react'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FilterMenu, type FilterGroup } from '../FilterMenu'

const DOSSIERS = [
  { value: 'a', label: 'Aebi, Anna' },
  { value: 'h', label: 'Hofer, Lukas' },
  { value: 'none', label: 'Ohne Dossier', separate: true }
]

function Harness({ withGroups = true }: { withGroups?: boolean }): React.JSX.Element {
  const [dossiers, setDossiers] = useState<string[]>([])
  const [period, setPeriod] = useState<string[]>([])
  const [sort, setSort] = useState('newest')
  const groups: FilterGroup[] = [
    {
      id: 'dossiers',
      label: 'Patientendossier',
      multiple: true,
      options: DOSSIERS,
      selected: dossiers,
      onChange: setDossiers,
      searchLabel: 'Patientendossier suchen',
      noMatch: 'Kein Patientendossier gefunden'
    },
    {
      id: 'period',
      label: 'Zeitraum',
      multiple: false,
      options: [
        { value: 'today', label: 'Heute' },
        { value: 'week', label: 'Letzte 7 Tage' }
      ],
      selected: period,
      onChange: setPeriod
    }
  ]
  return (
    <>
      <FilterMenu
        groups={withGroups ? groups : undefined}
        sort={{
          value: sort,
          options: [
            { value: 'newest', label: 'Neuste zuerst' },
            { value: 'title', label: 'Titel' }
          ],
          onChange: setSort
        }}
        onReset={() => {
          setDossiers([])
          setPeriod([])
        }}
      />
      <button type="button">danach</button>
      <output>{JSON.stringify({ dossiers, period, sort })}</output>
    </>
  )
}

const state = (): unknown => JSON.parse(screen.getByRole('status').textContent!)
const trigger = (): HTMLElement => screen.getByRole('button', { name: 'Filtern und sortieren' })
const row = (name: RegExp): HTMLElement => screen.getByRole('menuitem', { name })

describe('FilterMenu', () => {
  it('lässt mehrere Werte wählen und bleibt offen', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(trigger())
    await user.click(row(/Patientendossier/))
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Aebi, Anna' }))
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Ohne Dossier' }))
    expect(state()).toMatchObject({ dossiers: ['a', 'none'] })
    expect(row(/Patientendossier/)).toHaveTextContent('2')
    expect(trigger()).toHaveTextContent('1 Filter')
    expect(trigger()).toHaveAccessibleDescription('1 Filter aktiv')
  })

  it('zählt je Filter und setzt alle zusammen zurück (AK 9/10)', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(trigger())
    await user.click(row(/Patientendossier/))
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Hofer, Lukas' }))
    await user.click(row(/Zeitraum/))
    await user.click(screen.getByRole('menuitemradio', { name: 'Heute' }))
    expect(trigger()).toHaveTextContent('2 Filter')

    await user.click(screen.getByRole('menuitem', { name: 'Filter zurücksetzen' }))
    expect(state()).toEqual({ dossiers: [], period: [], sort: 'newest' })
    expect(screen.queryByRole('menuitem', { name: 'Filter zurücksetzen' })).toBeNull()
  })

  it('setzt über das × neben dem Knopf zurück, die Sortierung bleibt', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(trigger())
    await user.click(row(/Sortieren/))
    await user.click(screen.getByRole('menuitemradio', { name: 'Titel' }))
    await user.click(row(/Zeitraum/))
    await user.click(screen.getByRole('menuitemradio', { name: 'Heute' }))
    await user.click(screen.getByRole('button', { name: 'Alle Filter löschen' }))
    expect(state()).toEqual({ dossiers: [], period: [], sort: 'title' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(trigger()).toHaveFocus()
  })

  it('hebt eine Einzelwahl beim zweiten Klick auf, die Sortierung nicht', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(trigger())
    await user.click(row(/Zeitraum/))
    await user.click(screen.getByRole('menuitemradio', { name: 'Heute' }))
    await user.click(screen.getByRole('menuitemradio', { name: 'Heute' }))
    expect(state()).toMatchObject({ period: [] })
    await user.click(row(/Sortieren/))
    await user.click(screen.getByRole('menuitemradio', { name: 'Neuste zuerst' }))
    expect(state()).toMatchObject({ sort: 'newest' })
  })

  it('lässt sich ganz mit der Tastatur bedienen', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    trigger().focus()
    await user.keyboard('{Enter}')
    expect(row(/Patientendossier/)).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(row(/Zeitraum/)).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('menuitemradio', { name: 'Heute' })).toHaveFocus()
    await user.keyboard('{ArrowDown}{Enter}')
    expect(state()).toMatchObject({ period: ['week'] })
    await user.keyboard('{ArrowLeft}')
    expect(row(/Zeitraum/)).toHaveFocus()
    expect(screen.queryByRole('menu', { name: 'Zeitraum' })).toBeNull()

    await user.keyboard('{Enter}')
    await user.keyboard('{Escape}')
    expect(row(/Zeitraum/)).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(trigger()).toHaveFocus()
  })

  it('schliesst mit Tab und bei einem Klick daneben', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(trigger())
    await user.tab()
    expect(screen.queryByRole('menu')).toBeNull()
    await user.click(trigger())
    await user.click(screen.getByRole('button', { name: 'danach' }))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('sucht in den Dossiers und zeigt Gewählte beim nächsten Öffnen zuerst', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(trigger())
    await user.click(row(/Patientendossier/))
    const sub = (): HTMLElement => screen.getByRole('menu', { name: 'Patientendossier' })
    const input = screen.getByRole('textbox', { name: 'Patientendossier suchen' })
    await user.type(input, 'xyz')
    expect(within(sub()).getByText('Kein Patientendossier gefunden')).toBeInTheDocument()
    await user.clear(input)
    await user.type(input, 'hof')
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Hofer, Lukas' }))
    await user.click(row(/Zeitraum/))
    await user.click(row(/Patientendossier/))
    expect(
      within(sub())
        .getAllByRole('menuitemcheckbox')
        .map((option) => option.textContent)
    ).toEqual(['Hofer, Lukas', 'Ohne Dossier', 'Aebi, Anna'])
  })

  it('heisst ohne Filter «Sortieren»', async () => {
    const user = userEvent.setup()
    render(<Harness withGroups={false} />)
    await user.click(screen.getByRole('button', { name: 'Sortieren' }))
    expect(screen.getAllByRole('menuitem')).toHaveLength(1)
  })
})
