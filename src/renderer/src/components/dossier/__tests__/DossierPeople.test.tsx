import { describe, it, expect, vi } from 'vitest'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DossierPeople } from '../DossierPeople'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { createMockApi, emitApiEvent } from '../../../test/mockApi'
import type { DossierPerson } from '../../../../../shared/types/Speakers'

function makePerson(overrides: Partial<DossierPerson> = {}): DossierPerson {
  return {
    id: 'p2',
    dossierId: 'd1',
    role: 'Stiefvater',
    number: 1,
    isOwner: false,
    sessionCount: 1,
    ...overrides
  }
}

const OWNER = makePerson({ id: 'p1', role: 'Klient:in', isOwner: true, sessionCount: 4 })

/** `people` ist der Stand im Main-Prozess; Änderungen melden sich wie dort per Event. */
async function setup(
  people: DossierPerson[] = [OWNER, makePerson()],
  speakers: Partial<typeof window.api.speakers> = {}
) {
  const store = { people }
  const commit = (next: DossierPerson[]): void => {
    store.people = next
    emitApiEvent(window.api, 'sessions.onChanged', { deletedIds: [] })
    emitApiEvent(window.api, 'dossiers.onChanged', { deletedIds: [] })
  }
  window.api = createMockApi({
    speakers: {
      people: vi.fn().mockImplementation(async () => store.people),
      removePerson: vi.fn().mockImplementation(async (id: string) => {
        commit(store.people.filter((person) => person.id !== id))
        return { ok: true }
      }),
      changeRole: vi.fn().mockImplementation(async (id: string, role: string) => {
        commit(store.people.map((person) => (person.id === id ? { ...person, role } : person)))
        return { ok: true, person: store.people.find((person) => person.id === id) }
      }),
      addPerson: vi.fn().mockImplementation(async (_dossierId: string, role: string) => {
        const person = makePerson({ id: 'neu', role, sessionCount: 0 })
        commit([...store.people, person])
        return { ok: true, person }
      }),
      ...speakers
    }
  })
  await act(async () => {
    renderWithProviders(<DossierPeople dossierId="d1" />)
  })
  const section = screen.getByRole('region', { name: 'Personen' })
  return { section, store, user: userEvent.setup() }
}

const rows = (section: HTMLElement): (string | null)[] =>
  [...section.querySelectorAll('[data-person]')].map((el) => el.textContent)

const addButton = (): HTMLElement => screen.getByRole('button', { name: 'Person hinzufügen' })
const removeButton = (name = 'Stiefvater 1'): HTMLElement =>
  screen.getByRole('button', { name: `${name} entfernen` })
const editButton = (name = 'Stiefvater 1'): HTMLElement =>
  screen.getByRole('button', { name: `Rolle von ${name} ändern` })

describe('DossierPeople', () => {
  it('listet Rolle, Nummer und Anzahl Sitzungen; Klient:in 1 bleibt unveränderlich', async () => {
    const { section } = await setup([
      OWNER,
      makePerson(),
      makePerson({ id: 'p3', role: 'Mutter', number: 2, sessionCount: 0 })
    ])
    expect(window.api.speakers.people).toHaveBeenCalledWith('d1')
    expect(rows(section)).toEqual([
      'Klient:in 1 · 4 Sitzungen',
      'Stiefvater 1 · 1 Sitzung',
      'Mutter 2 · Keine Sitzungen'
    ])
    expect(editButton()).toBeInTheDocument()
    expect(removeButton()).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Klient:in 1/ })).not.toBeInTheDocument()
  })

  it.each(['sessions.onChanged', 'dossiers.onChanged'])('lädt bei %s nach', async (event) => {
    const { section, store } = await setup()
    store.people = [{ ...OWNER, sessionCount: 5 }]
    act(() => emitApiEvent(window.api, event, { deletedIds: [] }))
    await waitFor(() => expect(rows(section)).toEqual(['Klient:in 1 · 5 Sitzungen']))
  })

  it('fügt eine Person hinzu und gibt den Fokus an «Person hinzufügen» zurück', async () => {
    const { section, user } = await setup([OWNER])
    await user.click(addButton())
    expect(screen.getByRole('button', { name: 'Hinzufügen' })).toBeDisabled()
    expect(screen.getByLabelText('Rolle')).toHaveFocus()
    await user.keyboard('Mutter{Enter}')
    expect(window.api.speakers.addPerson).toHaveBeenCalledExactlyOnceWith('d1', 'Mutter')
    await waitFor(() => expect(rows(section)).toContain('Mutter 1 · Keine Sitzungen'))
    expect(screen.queryByLabelText('Rolle')).not.toBeInTheDocument()
    expect(addButton()).toHaveFocus()
  })

  it('legt bei doppeltem Enter nur eine Person an', async () => {
    let finish = (): void => {}
    const addPerson = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ ok: true, person: makePerson() })
        })
    )
    const { user } = await setup([OWNER], { addPerson })
    await user.click(addButton())
    await user.keyboard('Mutter{Enter}{Enter}')
    expect(addPerson).toHaveBeenCalledTimes(1)
    await act(async () => finish())
    expect(screen.queryByLabelText('Rolle')).not.toBeInTheDocument()
  })

  it('ändert die Rolle einer Person', async () => {
    const { section, user } = await setup()
    await user.click(editButton())
    const input = screen.getByLabelText('Rolle')
    expect(input).toHaveValue('Stiefvater')
    await user.clear(input)
    await user.type(input, 'Vater')
    await user.click(screen.getByRole('button', { name: 'Übernehmen' }))
    expect(window.api.speakers.changeRole).toHaveBeenCalledExactlyOnceWith('p2', 'Vater')
    await waitFor(() => expect(rows(section)).toContain('Vater 1 · 1 Sitzung'))
    expect(editButton('Vater 1')).toHaveFocus()
  })

  it('bricht mit Escape oder «Abbrechen» ab, ohne etwas zu ändern', async () => {
    const { user } = await setup()
    await user.click(editButton())
    await user.keyboard('x{Escape}')
    expect(screen.queryByLabelText('Rolle')).not.toBeInTheDocument()
    expect(editButton()).toHaveFocus()
    await user.click(addButton())
    await user.click(screen.getByRole('button', { name: 'Abbrechen' }))
    expect(addButton()).toHaveFocus()
    expect(window.api.speakers.changeRole).not.toHaveBeenCalled()
    expect(window.api.speakers.addPerson).not.toHaveBeenCalled()
  })

  it('behält die Eingabe, wenn das Speichern scheitert, und nennt den Grund', async () => {
    const { user } = await setup(undefined, {
      addPerson: vi.fn().mockResolvedValue({ ok: false, reason: 'not-found' }),
      changeRole: vi.fn().mockRejectedValue(new Error('kaputt'))
    })
    await user.click(addButton())
    await user.keyboard('Mutter{Enter}')
    expect(
      await screen.findByText(
        'Die Person konnte nicht hinzugefügt werden: Dieses Patientendossier gibt es nicht mehr.'
      )
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Rolle')).toHaveValue('Mutter')
    await user.click(editButton())
    await user.keyboard('{Enter}')
    expect(
      await screen.findByText(
        'Die Rolle der Person konnte nicht geändert werden: Bitte versuchen Sie es erneut.'
      )
    ).toBeInTheDocument()
  })

  it('fragt vor dem Entfernen einer zugeordneten Person nach', async () => {
    const { section, user } = await setup()
    await user.click(removeButton())
    const dialog = screen.getByRole('dialog', { name: 'Stiefvater 1 entfernen?' })
    expect(
      within(dialog).getByText(
        'Die Person ist in 1 Sitzung zugeordnet. Der Sprecher heisst dort danach wieder zum Beispiel «Person A».'
      )
    ).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Abbrechen' }))
    expect(window.api.speakers.removePerson).not.toHaveBeenCalled()
    expect(removeButton()).toHaveFocus()

    await user.click(removeButton())
    await user.click(screen.getByRole('button', { name: 'Person entfernen' }))
    expect(window.api.speakers.removePerson).toHaveBeenCalledExactlyOnceWith('p2')
    await waitFor(() => expect(rows(section)).toEqual(['Klient:in 1 · 4 Sitzungen']))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(addButton()).toHaveFocus()
  })

  it('nennt mehrere Sitzungen in der Mehrzahl', async () => {
    const { user } = await setup([OWNER, makePerson({ sessionCount: 3 })])
    await user.click(removeButton())
    expect(
      screen.getByText(
        'Die Person ist in 3 Sitzungen zugeordnet. Die Sprecher heissen dort danach wieder zum Beispiel «Person A».'
      )
    ).toBeInTheDocument()
  })

  it('entfernt eine nicht zugeordnete Person sofort', async () => {
    const { section, user } = await setup([OWNER, makePerson({ sessionCount: 0 })])
    await user.click(removeButton())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(window.api.speakers.removePerson).toHaveBeenCalledExactlyOnceWith('p2')
    await waitFor(() => expect(rows(section)).toEqual(['Klient:in 1 · 4 Sitzungen']))
    expect(addButton()).toHaveFocus()
  })

  describe('Doppelklick auf «Entfernen»', () => {
    const FATHER = makePerson({ id: 'p3', role: 'Vater', sessionCount: 0 })
    const people = [OWNER, makePerson({ sessionCount: 0 }), FATHER]

    it('ignoriert den zweiten Klick, unter dem inzwischen die nächste Person steht', async () => {
      const { section } = await setup(people)
      await act(async () => fireEvent.click(removeButton(), { detail: 1 }))
      await waitFor(() => expect(rows(section)).not.toContain('Stiefvater 1 · Keine Sitzungen'))
      await act(async () => fireEvent.click(removeButton('Vater 1'), { detail: 2 }))
      expect(window.api.speakers.removePerson).toHaveBeenCalledExactlyOnceWith('p2')
      expect(rows(section)).toContain('Vater 1 · Keine Sitzungen')
    })

    it('entfernt nichts, bis die Liste neu geladen ist', async () => {
      const { section } = await setup(people)
      let finish = (): void => {}
      const load = vi.mocked(window.api.speakers.people)
      const read = load.getMockImplementation()!
      load.mockImplementationOnce(async (id) => {
        await new Promise<void>((resolve) => (finish = resolve))
        return read(id)
      })
      await act(async () => fireEvent.click(removeButton(), { detail: 1 }))
      await act(async () => fireEvent.click(removeButton('Vater 1'), { detail: 1 }))
      expect(window.api.speakers.removePerson).toHaveBeenCalledExactlyOnceWith('p2')

      await act(async () => finish())
      await waitFor(() => expect(rows(section)).not.toContain('Stiefvater 1 · Keine Sitzungen'))
      await act(async () => fireEvent.click(removeButton('Vater 1'), { detail: 1 }))
      expect(window.api.speakers.removePerson).toHaveBeenCalledTimes(2)
    })
  })

  it.each([
    [
      'die Person fehlt',
      vi.fn().mockResolvedValue({ ok: false, reason: 'not-found' }),
      'Die Person konnte nicht entfernt werden: Es gibt sie nicht mehr.',
      addButton
    ],
    [
      'der Aufruf wirft',
      vi.fn().mockRejectedValue(new Error('kaputt')),
      'Die Person konnte nicht entfernt werden: Bitte versuchen Sie es erneut.',
      removeButton
    ]
  ])(
    'nennt den Grund, wenn das Entfernen scheitert: %s',
    async (_case, removePerson, text, focused) => {
      const { user } = await setup([OWNER, makePerson({ sessionCount: 0 })], { removePerson })
      await user.click(removeButton())
      expect(await screen.findByText(text)).toBeInTheDocument()
      expect(focused()).toHaveFocus()
    }
  )

  it('meldet einen Ladefehler und lädt auf Wunsch erneut', async () => {
    const people = vi.fn().mockRejectedValueOnce(new Error('kaputt')).mockResolvedValue([OWNER])
    const { section, user } = await setup([], { people })
    expect(await within(section).findByRole('alert')).toHaveTextContent(
      'Die Personen konnten nicht geladen werden.'
    )
    await user.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    await waitFor(() => expect(rows(section)).toEqual(['Klient:in 1 · 4 Sitzungen']))
    expect(within(section).queryByRole('alert')).not.toBeInTheDocument()
  })
})
