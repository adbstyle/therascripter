import { useState } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Editor } from '@tiptap/core'
import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import ReviewEditor from '../ReviewEditor'
import RouteView from '../../components/shell/RouteView'
import { ToastProvider } from '../../contexts/ToastContext'
import { _resetViewModeStoreForTests } from '../../viewMode/viewModeStore'
import { createMockApi, emitApiEvent } from '../../test/mockApi'
import { makeDossier, makeDossierRef } from '../../test/dossierFixtures'
import { renderWithProviders } from '../../test/renderWithProviders'
import type { ReviewData, ViewMode } from '../../../../shared/types'
import type { TipTapDocument } from '../../../../shared/types/TipTapDocument'
import type {
  AssignedSpeaker,
  AssignSpeakerInput,
  DossierPerson,
  SpeakerResult,
  SpeakerView
} from '../../../../shared/types/Speakers'

/** #257 — Sprecher im echten Editor zuordnen; nur die IPC-Oberfläche ist gemockt. */

const ANNA = makeDossierRef({ id: 'd1', lastName: 'Meier', firstName: 'Anna' })
const BEN = makeDossierRef({ id: 'd2', lastName: 'Meier', firstName: 'Ben' })
const SELF: AssignedSpeaker = { name: 'Therapeut:in 1', source: 'user', personId: null }

function person(id: string, role: string, dossierId = 'd1'): DossierPerson {
  return { id, dossierId, role, number: 1, isOwner: role === 'Klient:in', sessionCount: 0 }
}
const assigned = (p: DossierPerson, source: 'user' | 'system' = 'user'): AssignedSpeaker => ({
  name: `${p.role} ${p.number}`,
  source,
  personId: p.id
})
const CLIENT = person('p1', 'Klient:in')
const MOTHER = person('p2', 'Mutter')

const line = (key: string, text: string) => ({
  type: 'paragraph' as const,
  content: [
    { type: 'speakerLabel' as const, attrs: { speaker: key, label: `Person ${key}` } },
    { type: 'text' as const, text: ` ${text}` }
  ]
})
const TRANSCRIPT = {
  type: 'doc',
  content: [
    line('A', 'Wie war Ihre Woche?'),
    line('B', 'Eigentlich ganz gut.'),
    line('A', 'Schön.')
  ]
} as TipTapDocument
const WITHOUT_SPEAKERS: TipTapDocument = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Text des Berichts.' }] }]
}

function reviewData(document: TipTapDocument): ReviewData {
  return {
    document: structuredClone(document),
    entityMap: {},
    sessionType: 'audio',
    sessionTitle: 'Sitzung',
    titleSnapshot: null,
    processedWithModels: null,
    reviewAt: null,
    audioStats: null,
    createdAt: '2026-11-10T09:00:00.000Z',
    documentDate: null
  }
}

interface Options {
  document?: TipTapDocument
  viewMode?: ViewMode
  dossiers?: (typeof ANNA)[]
  /** Zuordnungen je Dossier; '' ohne Dossier. */
  speakers?: Record<string, SpeakerView['speakers']>
  dossierId?: string
  failFirstView?: boolean
}

const setupUser = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
type User = ReturnType<typeof setupUser>

/** Kleiner Ersatz für den Main-Prozess: `view` liest, was `assign` geschrieben hat. */
async function openEditor(options: Options = {}) {
  const dossiers = options.dossiers ?? [ANNA]
  const people = [CLIENT, MOTHER, person('p3', 'Klient:in', 'd2')]
  const store: Record<string, SpeakerView['speakers']> = structuredClone(options.speakers ?? {})
  const viewOf = (dossierId?: string): SpeakerView => {
    const current = dossiers.find((d) => d.id === dossierId) ?? dossiers[0]
    return {
      dossierId: current?.id ?? null,
      dossierCount: dossiers.length,
      speakers: { ...store[current?.id ?? ''] }
    }
  }
  const changed = (dossierId: string | null): SpeakerResult => {
    emitApiEvent(window.api, 'sessions.onChanged', { deletedIds: [] })
    emitApiEvent(window.api, 'dossiers.onChanged', { deletedIds: [] })
    return { ok: true, view: viewOf(dossierId ?? undefined) }
  }
  window.api = createMockApi({
    viewMode: { initial: options.viewMode ?? 'pseudonymized' },
    settings: { get: vi.fn().mockResolvedValue(true) },
    review: { load: vi.fn().mockResolvedValue(reviewData(options.document ?? TRANSCRIPT)) },
    dossiers: {
      listForSession: vi.fn().mockResolvedValue(dossiers),
      get: vi.fn(async (id: string) => makeDossier(dossiers.find((d) => d.id === id)))
    },
    speakers: {
      people: vi.fn(async (id: string) => people.filter((p) => p.dossierId === id)),
      customRoles: vi.fn().mockResolvedValue(['Pflegemutter']),
      view: vi.fn(async (_sessionId: string, dossierId?: string) => viewOf(dossierId)),
      assign: vi.fn(async ({ dossierId, speakerKey, target }: AssignSpeakerInput) => {
        const speakers = (store[dossierId ?? ''] ??= {})
        if (target.kind === 'none') delete speakers[speakerKey]
        else if (target.kind === 'self') speakers[speakerKey] = SELF
        else if (target.kind === 'newPerson') {
          const added = person('p-new', target.role, dossierId!)
          people.push(added)
          speakers[speakerKey] = assigned(added)
        } else speakers[speakerKey] = assigned(people.find((p) => p.id === target.personId)!)
        return changed(dossierId)
      }),
      swap: vi.fn(async (_id: string, dossierId: string, [a, b]: [string, string]) => {
        const speakers = store[dossierId]
        store[dossierId] = { [a]: speakers[b], [b]: speakers[a] }
        return changed(dossierId)
      })
    }
  })
  if (options.failFirstView) {
    vi.mocked(window.api.speakers.view).mockRejectedValueOnce(new Error('db'))
  }
  _resetViewModeStoreForTests()

  const onBack = vi.fn()
  const onDossierChange = vi.fn()
  function Host(): React.JSX.Element {
    const [dossierId, setDossierId] = useState(options.dossierId)
    return (
      <ReviewEditor
        sessionId="s1"
        onBack={onBack}
        dossierId={dossierId}
        onDossierChange={(id) => {
          onDossierChange(id)
          setDossierId(id)
        }}
      />
    )
  }
  const { unmount } = render(
    <ToastProvider>
      <Host />
    </ToastProvider>
  )
  await waitFor(() => expect(document.querySelector('.ProseMirror p')).not.toBeNull())
  // Namen, Dossiers und Übersicht sind da
  await act(async () => {})
  const user = setupUser()
  return { onBack, onDossierChange, unmount, user }
}

const transcriptElement = () => document.querySelector('.ProseMirror') as HTMLElement
const editorInstance = () => (transcriptElement() as HTMLElement & { editor: Editor }).editor
const namesInText = () =>
  within(transcriptElement())
    .getAllByRole('button', { name: /^Sprecher / })
    .map((label) => label.textContent)
const openTab = (user: User) => user.click(screen.getByRole('tab', { name: 'Sprecher' }))
const choiceOf = (key: string) =>
  screen.getByRole('button', { name: new RegExp(`^Person ${key}: .*zuordnen$`) })
const picker = (key: string) => screen.findByRole('dialog', { name: `Person ${key} zuordnen` })
async function choose(user: User, key: string, option: string | RegExp): Promise<void> {
  await user.click(choiceOf(key))
  await user.click(within(await picker(key)).getByRole('button', { name: option }))
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  // ProseMirror sucht beim Klick die Textstelle; jsdom kennt kein Layout
  document.elementFromPoint = () => null
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  Reflect.deleteProperty(document, 'elementFromPoint')
  _resetViewModeStoreForTests()
})

describe('ReviewEditor — Tab «Sprecher» (#257)', () => {
  it('erscheint nur mit mindestens einem Sprecher im Transkript', async () => {
    const { unmount, user } = await openEditor()
    await openTab(user)
    const panel = screen.getByRole('tabpanel', { name: 'Sprecher' })
    expect(within(panel).getByRole('heading', { name: 'Wer spricht?' })).toBeInTheDocument()
    expect(within(panel).getByText('«Wie war Ihre Woche?»')).toBeInTheDocument()
    expect(within(panel).getByText('Meier, Anna')).toBeInTheDocument()
    unmount()

    await openEditor({ document: WITHOUT_SPEAKERS })
    expect(screen.queryByRole('tab', { name: 'Sprecher' })).toBeNull()
  })

  it('ordnet eine Person zu und benennt alle Stellen im Text neu', async () => {
    const { user } = await openEditor()
    await openTab(user)
    expect(namesInText()).toEqual(['Person A', 'Person B', 'Person A'])

    await choose(user, 'A', 'Mutter 1')

    expect(window.api.speakers.assign).toHaveBeenCalledWith({
      sessionId: 's1',
      dossierId: 'd1',
      speakerKey: 'A',
      speakerKeys: ['A', 'B'],
      target: { kind: 'person', personId: 'p2' }
    })
    await waitFor(() => expect(namesInText()).toEqual(['Mutter 1', 'Person B', 'Mutter 1']))
    expect(choiceOf('A')).toHaveFocus()
    expect(choiceOf('A')).toHaveTextContent('Mutter 1')

    await choose(user, 'A', 'Nicht zugeordnet')
    await waitFor(() => expect(namesInText()).toEqual(['Person A', 'Person B', 'Person A']))
  })

  it('kennzeichnet nur die Ergänzung der App und tauscht User und Person', async () => {
    const { user } = await openEditor({
      speakers: { d1: { A: SELF, B: assigned(CLIENT, 'system') } }
    })
    await openTab(user)
    expect(screen.getAllByText('automatisch')).toHaveLength(1)

    await user.click(screen.getByRole('button', { name: 'Tauschen' }))
    expect(window.api.speakers.swap).toHaveBeenCalledWith('s1', 'd1', ['A', 'B'])
    await waitFor(() =>
      expect(namesInText()).toEqual(['Klient:in 1', 'Therapeut:in 1', 'Klient:in 1'])
    )
  })

  it.each([
    ['nur der User zugeordnet ist', { A: SELF }],
    ['beide der User sind', { A: SELF, B: SELF }],
    ['beide Personen sind', { A: assigned(CLIENT), B: assigned(MOTHER) }]
  ])('bietet «Tauschen» nicht an, wenn %s', async (_case, d1) => {
    const { user } = await openEditor({ speakers: { d1 } })
    await openTab(user)
    expect(screen.queryByRole('button', { name: 'Tauschen' })).toBeNull()
    expect(screen.queryByText('automatisch')).toBeNull()
  })

  it('legt eine neue Person mit eigener Rolle an und ordnet sie zu', async () => {
    const { user } = await openEditor()
    await openTab(user)
    await choose(user, 'B', 'Neue Person …')
    const dialog = await picker('B')
    const role = within(dialog).getByRole('textbox', { name: 'Rolle' })
    const hint =
      'Diese Rolle erscheint auch in pseudonymisierten Texten. Geben Sie keinen Namen ein.'
    expect(role).toHaveFocus()

    await user.click(within(dialog).getByRole('button', { name: 'Vater' }))
    expect(role).toHaveValue('Vater')
    expect(within(dialog).queryByText(hint)).toBeNull()
    await user.click(await within(dialog).findByRole('button', { name: 'Pflegemutter' }))
    expect(within(dialog).getByText(hint)).toBeInTheDocument()

    await user.clear(role)
    await user.type(role, 'Person{Enter}')
    expect(role).toBeInvalid()
    expect(window.api.speakers.assign).not.toHaveBeenCalled()

    await user.clear(role)
    await user.paste('Mut\u00ADter')
    expect(role).toHaveAccessibleDescription(/unsichtbare Zeichen sind nicht erlaubt/)

    await user.clear(role)
    await user.type(role, 'Stiefvater{Enter}')
    await waitFor(() => expect(namesInText()[1]).toBe('Stiefvater 1'))
    expect(window.api.speakers.assign).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        dossierId: 'd1',
        speakerKey: 'B',
        target: { kind: 'newPerson', role: 'Stiefvater' }
      })
    )
    expect(window.api.speakers.addPerson).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('bietet ohne Dossier nur den User selbst an und den Knopf zum Zuordnen', async () => {
    const { user, onBack } = await openEditor({ dossiers: [] })
    await openTab(user)
    await user.click(choiceOf('A'))
    const options = within(await picker('A')).getAllByRole('button')
    expect(options.map((option) => option.textContent)).toEqual([
      'Therapeut:in 1 (Ich)',
      'Nicht zugeordnet'
    ])
    await user.click(options[0])
    expect(window.api.speakers.assign).toHaveBeenCalledWith(
      expect.objectContaining({ dossierId: null, target: { kind: 'self' } })
    )

    await user.click(screen.getByRole('button', { name: 'Dossier zuordnen' }))
    await screen.findByRole('dialog', { name: /Patientendossiers für/ })
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onBack).not.toHaveBeenCalled()
  })
})

describe('ReviewEditor — erstes Dossier aus dem Tab zuordnen (#257)', () => {
  it('hält die Auswahl offen, bis sie geschlossen wird, und gibt dann den Fokus weiter', async () => {
    const { user } = await openEditor({ dossiers: [] })
    await openTab(user)
    await user.click(screen.getByRole('button', { name: 'Dossier zuordnen' }))
    const dialog = await screen.findByRole('dialog', { name: /Patientendossiers für/ })

    vi.mocked(window.api.dossiers.listForSession).mockResolvedValue([ANNA])
    vi.mocked(window.api.speakers.view).mockResolvedValue({
      dossierId: 'd1',
      dossierCount: 1,
      speakers: {}
    })
    await act(async () => emitApiEvent(window.api, 'sessions.onChanged', { deletedIds: [] }))
    expect(dialog).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('button', { name: /Zugeordnet: / })).toBeNull()
    expect(choiceOf('A')).toHaveFocus()
  })
})

describe('ReviewEditor — Auswahl am Namen im Text (#257)', () => {
  it.each(['pseudonymized', 'plain'] as const)(
    '%s: Klick und Enter öffnen sie, Esc schliesst nur sie',
    async (viewMode) => {
      const { user, onBack } = await openEditor({ viewMode })
      const label = within(transcriptElement()).getAllByRole('button', { name: /Person B/ })[0]

      await user.click(label)
      const dialog = await picker('B')
      expect(dialog).toContainElement(document.activeElement as HTMLElement)
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(label).toHaveFocus()

      await user.keyboard('{Enter}')
      await picker('B')
      await user.keyboard('{Escape}')
      expect(label).toHaveFocus()
      expect(onBack).not.toHaveBeenCalled()

      await user.keyboard('{Enter}')
      await user.click(within(await picker('B')).getByRole('button', { name: 'Klient:in 1' }))
      await waitFor(() => expect(namesInText()[1]).toBe('Klient:in 1'))
      expect(editorInstance().state.doc.childCount).toBe(3)
      // Ohne Fokus im Editor täte Cmd+Z dort nichts; Klartext ist schreibgeschützt
      expect(viewMode === 'plain' ? label : transcriptElement()).toHaveFocus()

      await user.keyboard('{Escape}')
      expect(onBack).toHaveBeenCalledTimes(1)
    }
  )

  it.each([
    ['nach einer Wahl', (user: User) => user.click(screen.getByText('Mutter 1'))],
    ['nach Esc', (user: User) => user.keyboard('{Escape}')],
    ['bei Klick daneben', (user: User) => user.click(screen.getByRole('contentinfo'))]
  ])('lässt den Namen im Text nicht ausgewählt: %s', async (_case, close) => {
    const { user } = await openEditor()
    const { view } = editorInstance()
    // jsdom kennt kein Layout: der Klick trifft den ersten Namen
    view.posAtCoords = () => ({ pos: 1, inside: 1 })
    await user.click(within(transcriptElement()).getAllByRole('button', { name: /Person A/ })[0])
    await picker('A')
    // Hinter dem Leerzeichen nach dem Namen: Getipptes klebt sonst am Namen
    const caretAtTextStart = (): void => {
      const { selection } = view.state
      expect(selection).toBeInstanceOf(TextSelection)
      expect([selection.from, selection.to]).toEqual([3, 3])
    }
    caretAtTextStart()
    await close(user)
    expect(screen.queryByRole('dialog')).toBeNull()
    caretAtTextStart()
  })

  it('macht den Namen auch auf anderem Weg nicht auswählbar', async () => {
    await openEditor()
    const { doc } = editorInstance().state
    expect(NodeSelection.isSelectable(doc.nodeAt(1)!)).toBe(false)
  })

  it('Cmd+Z macht nach einer Wahl die letzte Änderung am Text rückgängig', async () => {
    const { user } = await openEditor()
    act(() => {
      editorInstance().commands.insertContentAt(editorInstance().state.doc.content.size - 1, 'xy')
    })
    expect(transcriptElement()).toHaveTextContent('Schön.xy')
    await user.click(within(transcriptElement()).getAllByRole('button', { name: /Person A/ })[0])
    await user.click(within(await picker('A')).getByRole('button', { name: 'Mutter 1' }))
    await user.keyboard('{Control>}z{/Control}')
    expect(transcriptElement()).not.toHaveTextContent('Schön.xy')
  })

  it('kennzeichnet eine Zuordnung der App in der Auswahl und am Namen', async () => {
    const { user } = await openEditor({
      speakers: { d1: { A: assigned(MOTHER), B: assigned(CLIENT, 'system') } }
    })
    const open = (name: string) =>
      user.click(within(transcriptElement()).getAllByRole('button', { name })[0])
    await open('Sprecher Klient:in 1, automatisch, zuordnen')
    const marked = within(await picker('B')).getByText('automatisch')
    expect(marked.closest('button')).toHaveAttribute('aria-pressed', 'true')
    await user.keyboard('{Escape}')
    await open('Sprecher Mutter 1, zuordnen')
    expect(within(await picker('A')).queryByText('automatisch')).toBeNull()
  })

  it('nennt einen Ladefehler der Personen statt einer unvollständigen Liste', async () => {
    const { user } = await openEditor()
    vi.mocked(window.api.speakers.people).mockRejectedValueOnce(new Error('db'))
    await user.click(within(transcriptElement()).getAllByRole('button', { name: /Person A/ })[0])
    const dialog = await picker('A')
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Die Personen konnten nicht geladen werden.'
    )
    const retry = within(dialog).getByRole('button')
    expect(retry).toHaveAccessibleName('Erneut versuchen')
    expect(retry).toHaveFocus()

    await user.click(retry)
    expect(await within(dialog).findByRole('button', { name: 'Klient:in 1' })).toBeInTheDocument()
    expect(within(dialog).queryByRole('alert')).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Nicht zugeordnet' })).toHaveFocus()
  })

  it('meldet, wenn die Zuordnung nicht lädt, und öffnet später nichts von selbst', async () => {
    const { user } = await openEditor({ failFirstView: true })
    expect(
      screen.getByText(
        'Die Sprechernamen konnten nicht geladen werden. Öffnen Sie den Eintrag erneut.'
      )
    ).toBeInTheDocument()
    await user.click(within(transcriptElement()).getAllByRole('button', { name: /Person A/ })[0])
    expect(screen.queryByRole('dialog')).toBeNull()

    await act(async () => emitApiEvent(window.api, 'sessions.onChanged', { deletedIds: [] }))
    expect(screen.queryByRole('dialog')).toBeNull()
    await user.click(within(transcriptElement()).getAllByRole('button', { name: /Person A/ })[0])
    await picker('A')
  })

  it('misst neu, wenn der Inhalt wächst, und wechselt auf die Seite mit genug Platz', async () => {
    const observers: Array<{ callback: () => void; targets: Element[] }> = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly entry: (typeof observers)[number]
        constructor(callback: () => void) {
          this.entry = { callback, targets: [] }
          observers.push(this.entry)
        }
        observe(target: Element): void {
          this.entry.targets.push(target)
        }
        disconnect(): void {
          this.entry.targets = []
        }
      }
    )
    const { user } = await openEditor()
    const label = within(transcriptElement()).getAllByRole('button', { name: /Person A/ })[0]
    const rect = { top: 600, bottom: 620, left: 100, right: 160, width: 60, height: 20 }
    label.getBoundingClientRect = () => rect as DOMRect
    await user.click(label)
    const dialog = await picker('A')
    expect(dialog.style.top).toBe('624px')

    Object.defineProperty(dialog, 'scrollHeight', { value: 300 })
    const observer = observers.find(({ targets }) => targets.some((el) => dialog.contains(el)))
    act(() => observer!.callback())
    expect(dialog.style.top).toBe('')
    expect(dialog.style.bottom).toBe(`${window.innerHeight - 600 + 4}px`)
    expect(dialog.style.maxHeight).toBe('588px')

    // Fenster so klein, dass der Name darunter läge: die Auswahl bleibt darin
    const height = window.innerHeight
    window.innerHeight = 300
    act(() => void window.dispatchEvent(new Event('resize')))
    expect(dialog.style.bottom).toBe('4px')
    expect(dialog.style.maxHeight).toBe('288px')
    window.innerHeight = height
  })

  it('lässt sich mit den Pfeiltasten bedienen und schliesst bei Klick daneben', async () => {
    const { user } = await openEditor()
    await user.click(within(transcriptElement()).getAllByRole('button', { name: /Person A/ })[0])
    const dialog = await picker('A')
    expect(within(dialog).getByRole('button', { name: 'Nicht zugeordnet' })).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(within(dialog).getByRole('button', { name: 'Therapeut:in 1 (Ich)' })).toHaveFocus()
    await user.click(screen.getByRole('contentinfo'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('ReviewEditor — Sicht bei mehreren Dossiers (#257)', () => {
  const speakers = {
    d1: { B: assigned(CLIENT) },
    d2: { B: assigned(MOTHER) }
  }

  it('zeigt die Sicht im Kopf und lädt sie beim Umschalten neu', async () => {
    const { user, onDossierChange } = await openEditor({ dossiers: [ANNA, BEN], speakers })
    const scope = screen.getByRole('combobox', { name: 'Sprechernamen aus:' })
    expect(scope).toHaveDisplayValue('Meier, Anna')
    expect(namesInText()[1]).toBe('Klient:in 1')

    await user.selectOptions(scope, 'Meier, Ben')
    expect(onDossierChange).toHaveBeenCalledWith('d2')
    await waitFor(() => expect(namesInText()[1]).toBe('Mutter 1'))
    expect(window.api.speakers.view).toHaveBeenLastCalledWith('s1', 'd2')
    expect(scope).toHaveDisplayValue('Meier, Ben')

    await openTab(user)
    await user.click(choiceOf('A'))
    expect(
      within(await picker('A')).getByText('Gilt in allen Dossiers dieser Sitzung')
    ).toBeInTheDocument()
  })

  it('zeigt mit einem Dossier keine Sicht', async () => {
    const { user } = await openEditor()
    expect(screen.queryByRole('combobox', { name: 'Sprechernamen aus:' })).toBeNull()
    await openTab(user)
    await user.click(choiceOf('A'))
    expect(within(await picker('A')).queryByText(/Gilt in allen Dossiers/)).toBeNull()
  })

  it('nennt Namen und Sicht in Kopie und Markdown-Datei, frisch geladen', async () => {
    const { user } = await openEditor({ dossiers: [ANNA, BEN], speakers, dossierId: 'd2' })
    vi.mocked(window.api.speakers.view).mockResolvedValueOnce({
      dossierId: 'd2',
      dossierCount: 2,
      speakers: { B: { name: 'Vater 1', source: 'user', personId: 'p9' } }
    })
    await user.click(screen.getByRole('button', { name: 'Pseudonymisiert kopieren' }))
    expect(await screen.findByText('In Zwischenablage kopiert')).toBeInTheDocument()
    const text = vi.mocked(window.api.review.exportClipboard).mock.calls[0][0]
    expect(text).toContain('Sprechernamen aus der Sicht eines von 2 Patientendossiers.')
    expect(text).toContain('[Vater 1]: Eigentlich ganz gut.')

    await user.click(screen.getByRole('button', { name: 'Pseudonymisiert als Datei kopieren' }))
    expect(await screen.findByText('Datei in Zwischenablage kopiert')).toBeInTheDocument()
    const markdown = vi.mocked(window.api.review.exportMarkdownFile).mock.calls[0][2]
    expect(markdown).toContain('Sprechernamen aus der Sicht von «Patientendossier 2».')
    expect(markdown).toContain('[Mutter 1]: Eigentlich ganz gut.')
  })

  it('wartet beim Kopieren auf eine laufende Zuordnung', async () => {
    const { user } = await openEditor()
    const assign = vi.mocked(window.api.speakers.assign)
    const write = assign.getMockImplementation()!
    let release = (): void => {}
    assign.mockImplementationOnce(async (input) => {
      await new Promise<void>((resolve) => (release = resolve))
      return write(input)
    })
    await openTab(user)
    await choose(user, 'A', 'Mutter 1')
    await user.click(screen.getByRole('button', { name: 'Pseudonymisiert kopieren' }))
    await user.click(screen.getByRole('button', { name: 'Pseudonymisiert als Datei kopieren' }))
    expect(window.api.review.exportClipboard).not.toHaveBeenCalled()
    expect(window.api.review.exportMarkdownFile).not.toHaveBeenCalled()

    await act(async () => release())
    await waitFor(() => expect(window.api.review.exportMarkdownFile).toHaveBeenCalledTimes(1))
    expect(window.api.review.exportClipboard).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('[Mutter 1]: Wie war Ihre Woche?')
    )
    expect(vi.mocked(window.api.review.exportMarkdownFile).mock.calls[0][2]).toContain(
      '[Mutter 1]: Wie war Ihre Woche?'
    )
  })

  it('kopiert nichts, wenn sich die Namen nicht laden lassen', async () => {
    const { user } = await openEditor()
    vi.mocked(window.api.speakers.view).mockRejectedValueOnce(new Error('db'))
    await user.click(screen.getByRole('button', { name: 'Pseudonymisiert kopieren' }))
    expect(await screen.findByText('Kopieren fehlgeschlagen')).toBeInTheDocument()
    expect(window.api.review.exportClipboard).not.toHaveBeenCalled()
  })

  const copied = (): string => {
    const setData = vi.fn()
    fireEvent.copy(transcriptElement(), { clipboardData: { setData, clearData: vi.fn() } })
    return setData.mock.calls.find(([type]) => type === 'text/plain')?.[1]
  }

  it.each([
    ['pseudonymized', 'Sprechernamen aus der Sicht eines von 2 Patientendossiers.'],
    ['plain', 'Sprechernamen aus der Sicht von «Patientendossier: Anna Meier».']
  ] as const)(
    '%s: Cmd+A, Cmd+C nennt direkt nach dem Laden Namen und Sicht',
    async (viewMode, note) => {
      await openEditor({ dossiers: [ANNA, BEN], speakers, viewMode })
      editorInstance().commands.selectAll()
      expect(copied()).toBe(
        `${note}\n\n[Person A]: Wie war Ihre Woche?\n[Klient:in 1]: Eigentlich ganz gut.\n[Person A]: Schön.`
      )
    }
  )

  it('Cmd+C einer Teilauswahl und bei einem Dossier bleibt ohne Hinweis', async () => {
    const { unmount } = await openEditor({ dossiers: [ANNA, BEN], speakers })
    const { doc } = editorInstance().state
    editorInstance().commands.setTextSelection({ from: 1, to: doc.content.size - 3 })
    expect(copied()).toMatch(/^\[Person A\]: Wie war/)
    unmount()

    await openEditor({ speakers })
    editorInstance().commands.selectAll()
    expect(copied()).toMatch(/^\[Person A\]: Wie war/)
  })
})

describe('ReviewEditor — Zuordnen lässt das Dokument unberührt (#257)', () => {
  it('behält getippten Text, lädt nicht neu und speichert nicht', async () => {
    const { user, unmount } = await openEditor()
    await openTab(user)
    await choose(user, 'A', 'Mutter 1')
    await waitFor(() => expect(namesInText()[0]).toBe('Mutter 1'))
    for (let i = 0; i < 4; i++) await act(async () => vi.advanceTimersByTime(2500))
    unmount()
    expect(window.api.review.save).not.toHaveBeenCalled()

    const second = await openEditor()
    act(() => {
      editorInstance().commands.insertContent('Getippt')
    })
    await openTab(second.user)
    await choose(second.user, 'A', 'Mutter 1')
    await waitFor(() => expect(namesInText()[0]).toBe('Mutter 1'))
    await act(async () => emitApiEvent(window.api, 'sessions.onChanged', { deletedIds: [] }))
    expect(transcriptElement()).toHaveTextContent('Getippt')
    expect(window.api.review.load).toHaveBeenCalledTimes(1)
    second.unmount()
    const saved = vi.mocked(window.api.review.save).mock.calls[0][1]
    expect(JSON.stringify(saved)).toContain('"label":"Person A"')
    expect(JSON.stringify(saved)).not.toContain('Mutter')
  })

  it('zeigt bei zwei raschen Wahlen die zweite, auch wenn die erste Antwort spät kommt', async () => {
    const { user } = await openEditor()
    const assign = vi.mocked(window.api.speakers.assign)
    const write = assign.getMockImplementation()!
    let release = (): void => {}
    assign.mockImplementationOnce(async (input) => {
      await new Promise<void>((resolve) => (release = resolve))
      return write(input)
    })
    await openTab(user)
    await choose(user, 'A', 'Mutter 1')
    await choose(user, 'A', 'Klient:in 1')
    expect(assign).toHaveBeenCalledTimes(1)

    await act(async () => release())
    await waitFor(() => expect(assign).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(namesInText()[0]).toBe('Klient:in 1'))
  })

  it('meldet einen Fehlschlag und lädt die Sicht neu', async () => {
    const { user } = await openEditor()
    await openTab(user)
    vi.mocked(window.api.speakers.assign).mockResolvedValueOnce({ ok: false, reason: 'not-found' })
    const before = vi.mocked(window.api.speakers.view).mock.calls.length
    await choose(user, 'A', 'Mutter 1')
    expect(
      await screen.findByText('Der Sprecher konnte nicht zugeordnet werden.')
    ).toBeInTheDocument()
    expect(vi.mocked(window.api.speakers.view).mock.calls.length).toBeGreaterThan(before)
    expect(namesInText()[0]).toBe('Person A')
  })
})

describe('ReviewEditor — Sprechblasen', () => {
  const sides = () =>
    [...transcriptElement().querySelectorAll(':scope > p.speaker-bubble')].map((p) =>
      p.classList.contains('speaker-bubble-self') ? 'right' : 'left'
    )

  it('stellt den User nach dem Laden rechts', async () => {
    await openEditor({ speakers: { d1: { A: SELF, B: assigned(CLIENT) } } })
    expect(sides()).toEqual(['right', 'left', 'right'])
  })

  it('wechselt die Seite beim Zuordnen und Tauschen, ohne zu speichern', async () => {
    const { user } = await openEditor()
    expect(sides()).toEqual(['left', 'left', 'left'])

    await openTab(user)
    await choose(user, 'B', /^Therapeut:in 1/)
    await waitFor(() => expect(sides()).toEqual(['left', 'right', 'left']))

    await choose(user, 'A', 'Klient:in 1')
    await user.click(screen.getByRole('button', { name: /Tauschen/ }))
    await waitFor(() => expect(sides()).toEqual(['right', 'left', 'right']))

    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(window.api.review.save).not.toHaveBeenCalled()
  })
})

describe('RouteView — Sicht der Route (#257)', () => {
  it('öffnet die Sitzung aus Sicht des Dossiers und merkt sich das Umschalten', async () => {
    await openEditor({ dossiers: [ANNA, BEN] }).then(({ unmount }) => unmount())
    vi.mocked(window.api.speakers.view).mockClear()
    renderWithProviders(<RouteView />, {
      route: { kind: 'session', sessionId: 's1', dossierId: 'd2' }
    })
    const scope = await screen.findByRole('combobox', { name: 'Sprechernamen aus:' })
    expect(scope).toHaveDisplayValue('Meier, Ben')
    await setupUser().selectOptions(scope, 'Meier, Anna')
    await waitFor(() => expect(scope).toHaveDisplayValue('Meier, Anna'))
    expect(window.api.speakers.view).toHaveBeenLastCalledWith('s1', 'd1')
  })
})
