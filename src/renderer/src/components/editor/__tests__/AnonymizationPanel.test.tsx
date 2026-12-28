import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AnonymizationPanel } from '../AnonymizationPanel'
import type { TipTapInlineNode } from '../../../../../shared/types/TipTapDocument'
import { chipSpots } from '../../../extensions/chipSpots'
import {
  createTestEditor,
  type TestEditorHandle
} from '../../../../../test-support/createTestEditor'
import type {
  AnonymizationOverviewData,
  AnonymizedIdentity
} from '../../../hooks/useAnonymizationOverview'

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', {
    configurable: true,
    value() {
      return {
        x: 100,
        y: 100,
        width: 240,
        height: 120,
        top: 100,
        left: 100,
        right: 340,
        bottom: 220,
        toJSON() {}
      }
    }
  })
})

function makeIdentity(overrides: Partial<AnonymizedIdentity> = {}): AnonymizedIdentity {
  const variants = overrides.variants ?? [{ text: 'Anna', count: 1, source: 'ner' as const }]
  let canonicalVariant = variants[0]
  let canonicalNonBlocklistVariant: AnonymizedIdentity['canonicalNonBlocklistVariant'] =
    variants[0].source !== 'blocklist' ? variants[0] : null
  let allVariantsBlocklisted = variants[0].source === 'blocklist'
  for (let i = 1; i < variants.length; i++) {
    const v = variants[i]
    if (v.text.length > canonicalVariant.text.length) canonicalVariant = v
    if (v.source !== 'blocklist') {
      allVariantsBlocklisted = false
      if (
        canonicalNonBlocklistVariant === null ||
        v.text.length > canonicalNonBlocklistVariant.text.length
      ) {
        canonicalNonBlocklistVariant = v
      }
    }
  }
  return {
    entityId: 'person-1',
    type: 'PERSON',
    number: 1,
    placeholder: '[PERSON 1]',
    variants,
    totalCount: variants.reduce((sum, v) => sum + v.count, 0),
    canonicalVariant,
    canonicalNonBlocklistVariant,
    allVariantsBlocklisted,
    ...overrides
  }
}

function makeData(identity: AnonymizedIdentity): AnonymizationOverviewData {
  return {
    groups: [{ type: identity.type, label: 'Person', identities: [identity] }],
    totalIdentities: 1,
    totalChips: identity.totalCount
  }
}

function setup(data: AnonymizationOverviewData) {
  const onRevert = vi.fn()
  const onChangeType = vi.fn()
  const onAddToBlocklist = vi.fn()
  const utils = render(
    <AnonymizationPanel
      data={data}
      editor={null}
      onRevert={onRevert}
      onChangeType={onChangeType}
      onAddToBlocklist={onAddToBlocklist}
    />
  )
  return { ...utils, onRevert, onChangeType, onAddToBlocklist }
}

describe('AnonymizationPanel', () => {
  it('renders the empty state when no identities exist', () => {
    setup({ groups: [], totalIdentities: 0, totalChips: 0 })
    expect(screen.getByText('Keine Pseudonymisierungen')).toBeInTheDocument()
  })

  it('shows a direct revert button and a separate "more actions" menu trigger', () => {
    setup(makeData(makeIdentity()))
    const revert = screen.getByRole('button', { name: /Pseudonym Person 1 rückgängig machen/ })
    const trigger = screen.getByRole('button', { name: /Weitere Aktionen für Person 1/ })
    expect(revert).toBeInTheDocument()
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
  })

  it('opens a 2-item menu (Typ ändern, Sperrliste) without the revert item', async () => {
    const user = userEvent.setup()
    setup(makeData(makeIdentity()))
    await user.click(screen.getByRole('button', { name: /Weitere Aktionen für Person 1/ }))
    const menu = screen.getByRole('menu', { name: /Aktionen für PERSON 1/i })
    const items = within(menu).getAllByRole('menuitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('Typ ändern')
    expect(items[1]).toHaveTextContent('Zur Sperrliste hinzufügen')
    expect(within(menu).queryByText('Pseudonym rückgängig machen')).toBeNull()
  })

  it('calls onRevert with the entityId when the inline revert button is clicked', async () => {
    const user = userEvent.setup()
    const { onRevert } = setup(makeData(makeIdentity()))
    await user.click(screen.getByRole('button', { name: /Pseudonym Person 1 rückgängig machen/ }))
    expect(onRevert).toHaveBeenCalledWith('person-1')
  })

  it('the inline revert button does not open the popover', async () => {
    const user = userEvent.setup()
    setup(makeData(makeIdentity()))
    await user.click(screen.getByRole('button', { name: /Pseudonym Person 1 rückgängig machen/ }))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('calls onChangeType with the new type when a "Typ ändern" option is picked', async () => {
    const user = userEvent.setup()
    const { onChangeType } = setup(makeData(makeIdentity()))
    await user.click(screen.getByRole('button', { name: /Weitere Aktionen für Person 1/ }))
    await user.click(screen.getByRole('menuitem', { name: /Typ ändern/ }))
    await user.click(screen.getByRole('menuitem', { name: /^Ort$/ }))
    expect(onChangeType).toHaveBeenCalledWith('person-1', 'ORT')
  })

  it('calls onAddToBlocklist using the longest variant as canonical text', async () => {
    const user = userEvent.setup()
    const identity = makeIdentity({
      variants: [
        { text: 'Müller', count: 2, source: 'ner' },
        { text: 'Hans Müller', count: 1, source: 'ner' },
        { text: 'Hans', count: 1, source: 'ner' }
      ],
      totalCount: 4
    })
    const { onAddToBlocklist } = setup(makeData(identity))

    await user.click(screen.getByRole('button', { name: /Weitere Aktionen für Person 1/ }))
    await user.click(screen.getByRole('menuitem', { name: /Zur Sperrliste hinzufügen/ }))
    await user.click(screen.getByRole('menuitem', { name: /^Person$/ }))

    expect(onAddToBlocklist).toHaveBeenCalledWith('person-1', 'Hans Müller', 'PERSON')
  })

  it('disables "Zur Sperrliste hinzufügen" only when ALL variants are blocklisted (AC6)', async () => {
    const user = userEvent.setup()
    const identity = makeIdentity({
      variants: [
        { text: 'Müller', count: 1, source: 'blocklist' },
        { text: 'Hans Müller', count: 2, source: 'blocklist' }
      ],
      totalCount: 3
    })
    setup(makeData(identity))

    await user.click(screen.getByRole('button', { name: /Weitere Aktionen für Person 1/ }))
    const item = screen.getByRole('menuitem', { name: /Zur Sperrliste hinzufügen/ })
    expect(item).toHaveAttribute('aria-disabled', 'true')
    expect(within(item).getByText('Bereits in Sperrliste')).toBeInTheDocument()
  })

  it('keeps "Zur Sperrliste hinzufügen" enabled for a mixed-source identity', async () => {
    const user = userEvent.setup()
    const identity = makeIdentity({
      variants: [
        { text: 'Müller', count: 1, source: 'ner' },
        { text: 'Hans Müller', count: 2, source: 'blocklist' }
      ],
      totalCount: 3
    })
    setup(makeData(identity))

    await user.click(screen.getByRole('button', { name: /Weitere Aktionen für Person 1/ }))
    const item = screen.getByRole('menuitem', { name: /Zur Sperrliste hinzufügen/ })
    expect(item).not.toHaveAttribute('aria-disabled', 'true')
    expect(within(item).queryByText('Bereits in Sperrliste')).toBeNull()
  })

  it('uses the non-blocklist canonical variant when adding a mixed-source identity', async () => {
    const user = userEvent.setup()
    const identity = makeIdentity({
      variants: [
        { text: 'Müller', count: 1, source: 'ner' },
        { text: 'Hans Müller', count: 2, source: 'blocklist' }
      ],
      totalCount: 3
    })
    const { onAddToBlocklist } = setup(makeData(identity))

    await user.click(screen.getByRole('button', { name: /Weitere Aktionen für Person 1/ }))
    await user.click(screen.getByRole('menuitem', { name: /Zur Sperrliste hinzufügen/ }))
    await user.click(screen.getByRole('menuitem', { name: /^Person$/ }))

    // Müller is the only non-blocklist variant — used as the term so we don't
    // duplicate the existing "Hans Müller" Sperrliste row.
    expect(onAddToBlocklist).toHaveBeenCalledWith('person-1', 'Müller', 'PERSON')
  })

  it('reflects the menu open state on the trigger via aria-expanded', async () => {
    const user = userEvent.setup()
    setup(makeData(makeIdentity()))
    const trigger = screen.getByRole('button', { name: /Weitere Aktionen für Person 1/ })
    await user.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
  })

  it('returns focus to the trigger after Escape (dismissed close)', async () => {
    const user = userEvent.setup()
    setup(makeData(makeIdentity()))
    const trigger = screen.getByRole('button', { name: /Weitere Aktionen für Person 1/ })
    await user.click(trigger)
    await user.keyboard('{Escape}')
    expect(trigger).toHaveFocus()
  })

  it('does NOT refocus the trigger after activating an action (lets the editor own focus)', async () => {
    const user = userEvent.setup()
    const { onChangeType } = setup(makeData(makeIdentity()))
    const trigger = screen.getByRole('button', { name: /Weitere Aktionen für Person 1/ })
    /*
     * Park focus somewhere neutral before the action — simulates the editor
     * having focus when the host's action handler fires editor.commands.focus().
     * If closeMenu refocused the trigger on activation it would steal focus
     * back from this neutral element.
     */
    document.body.focus()
    await user.click(trigger)
    await user.click(screen.getByRole('menuitem', { name: /Typ ändern/ }))
    await user.click(screen.getByRole('menuitem', { name: /^Ort$/ }))
    expect(onChangeType).toHaveBeenCalledWith('person-1', 'ORT')
    expect(trigger).not.toHaveFocus()
  })

  it('shows the distinct names once and one icon per source', () => {
    const identity = makeIdentity({
      variants: [
        { text: 'Müller', count: 2, source: 'ner' },
        { text: 'Hans Müller', count: 1, source: 'blocklist' },
        { text: 'Müller', count: 1, source: 'blocklist' }
      ],
      totalCount: 4
    })
    setup(makeData(identity))

    expect(screen.getByText('Müller, Hans Müller')).toHaveAttribute('data-original')
    expect(screen.getByText('4 Stellen')).toBeInTheDocument()
    expect(screen.getByLabelText('Automatisch erkannt (NER)')).toBeInTheDocument()
    expect(screen.getByLabelText('Sperrliste')).toBeInTheDocument()
  })
})

describe('AnonymizationPanel — originals not selectable (#203 AK 9)', () => {
  it('excludes the originals from a native select-all copy', () => {
    setup(makeData(makeIdentity()))
    expect(screen.getByText(/Anna/)).toHaveClass('select-none')
  })

  it('read-only (Klartext) hides every action but the jump', () => {
    render(
      <AnonymizationPanel
        data={makeData(makeIdentity())}
        editor={null}
        readOnly
        onRevert={vi.fn()}
        onChangeType={vi.fn()}
        onAddToBlocklist={vi.fn()}
      />
    )
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Person 1Anna, zur Stelle im Text'
    ])
  })
})

describe('AnonymizationPanel — Stellen im Text', () => {
  const chip = (entityId: string, number: number, original: string): TipTapInlineNode => ({
    type: 'placeholderChip',
    attrs: { entityId, type: 'PERSON', number, source: 'ner', original }
  })

  let handle: TestEditorHandle
  afterEach(() => {
    handle.destroy()
    document.body.innerHTML = ''
  })

  function setupSpots(readOnly = false) {
    handle = createTestEditor({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [chip('a', 1, 'Anna'), chip('b', 2, 'Bea'), chip('a', 1, 'Anna')]
        }
      ]
    })
    document.body.appendChild(handle.editor.view.dom)
    const data: AnonymizationOverviewData = {
      groups: [
        {
          type: 'PERSON',
          label: 'Person',
          identities: [
            makeIdentity({ entityId: 'a', totalCount: 2 }),
            makeIdentity({
              entityId: 'b',
              number: 2,
              variants: [{ text: 'Bea', count: 1, source: 'ner' }]
            })
          ]
        }
      ],
      totalIdentities: 2,
      totalChips: 3
    }
    const onJump = vi.fn()
    render(
      <AnonymizationPanel
        data={data}
        editor={handle.editor}
        onJump={onJump}
        readOnly={readOnly}
        onRevert={vi.fn()}
        onChangeType={vi.fn()}
        onAddToBlocklist={vi.fn()}
      />
    )
    return { onJump, user: userEvent.setup() }
  }

  const spot = () => chipSpots(handle.editor.state)
  const line = () => screen.getByRole('button', { name: /Person 1.*zur Stelle im Text/ })

  it('steps forward and back through the places and says where it is', async () => {
    const { user, onJump } = setupSpots()
    await user.click(line())
    expect(spot()).toMatchObject({ entityId: 'a', active: 0 })
    expect(line()).toHaveAttribute('aria-current', 'true')
    expect(screen.getByText('1 von 2 Stellen')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Nächste Stelle von Person 1' }))
    expect(screen.getByRole('status')).toHaveTextContent('Stelle 2 von 2')
    await user.click(screen.getByRole('button', { name: 'Vorherige Stelle von Person 1' }))
    expect(spot()?.active).toBe(0)
    expect(onJump).toHaveBeenCalledTimes(3)
  })

  it('has no arrows for a single place and «1 Stelle»', () => {
    setupSpots()
    expect(screen.queryByRole('button', { name: /Stelle von Person 2/ })).toBeNull()
    expect(screen.getByText('1 Stelle')).toBeInTheDocument()
  })

  it('jumps in the read-only view', async () => {
    const { user } = setupSpots(true)
    handle.editor.setEditable(false, false)
    await user.click(line())
    await user.click(screen.getByRole('button', { name: 'Nächste Stelle von Person 1' }))
    expect(spot()?.active).toBe(1)
  })

  it('clears on Escape, before a window handler sees an unused key', async () => {
    const { user } = setupSpots()
    const prevented: boolean[] = []
    const onKey = (e: KeyboardEvent): void => void prevented.push(e.defaultPrevented)
    window.addEventListener('keydown', onKey)
    await user.click(line())
    await user.keyboard('{Escape}')
    expect(spot()).toBeNull()
    await user.keyboard('{Escape}')
    window.removeEventListener('keydown', onKey)
    expect(prevented).toEqual([true, false])
  })

  it('clears on a pointerdown in the text, not elsewhere', async () => {
    const { user } = setupSpots()
    await user.click(line())
    fireEvent.pointerDown(document.body)
    expect(spot()).not.toBeNull()
    act(() => void fireEvent.pointerDown(handle.editor.view.dom))
    expect(spot()).toBeNull()
    expect(line()).not.toHaveAttribute('aria-current')
  })
})
