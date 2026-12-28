import { describe, it, expect, vi, afterEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Info } from 'lucide-react'
import { SecondaryTabs } from '../SecondaryTabs'

const TABS = [
  { id: 'a' as const, label: 'Alpha', icon: Info, badge: 7 },
  { id: 'b' as const, label: 'Bravo', icon: Info }
]

function setup(activeId: 'a' | 'b' = 'a') {
  const onChange = vi.fn()
  render(
    <SecondaryTabs
      tabs={TABS}
      activeId={activeId}
      onChange={onChange}
      ariaLabel="Test tabs"
      idPrefix="t"
    />
  )
  return { onChange }
}

describe('SecondaryTabs', () => {
  it('exposes a tablist with one tab per entry and the correct selected state', () => {
    setup('a')
    const tablist = screen.getByRole('tablist', { name: 'Test tabs' })
    expect(tablist).toBeInTheDocument()

    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(2)
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
    expect(tabs[1]).toHaveAttribute('aria-selected', 'false')

    expect(tabs[0]).toHaveAttribute('aria-controls', 't-panel-a')
    expect(tabs[1]).toHaveAttribute('aria-controls', 't-panel-b')
  })

  it('keeps names unshortened and left aligned in a horizontally scrollable strip (#290 AK 3)', () => {
    setup('a')
    expect(screen.getByRole('tablist')).toHaveClass('overflow-x-auto')
    for (const tab of screen.getAllByRole('tab')) {
      expect(tab).toHaveClass('shrink-0', 'whitespace-nowrap', 'text-sm', 'font-normal')
      expect(tab.className).not.toMatch(/flex-1|truncate|justify-center/)
    }
  })

  it('shows a decorative icon in every tab and frames only the active one', () => {
    setup('a')
    const [active, inactive] = screen.getAllByRole('tab')
    for (const tab of [active, inactive]) {
      expect(tab.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    }
    expect(active).toHaveClass('border-border-strong', 'bg-surface-2')
    expect(inactive).toHaveClass('border-transparent')
    expect(screen.getByRole('tablist')).toHaveClass('h-11', 'border-b')
  })

  it('names a warning for screen readers', () => {
    render(
      <SecondaryTabs
        tabs={[{ id: 'a', label: 'Alpha', icon: Info, alert: 'Nicht gespeichert' }]}
        activeId="a"
        onChange={vi.fn()}
        ariaLabel="Test tabs"
        idPrefix="t"
      />
    )
    expect(screen.getByRole('tab', { name: 'Alpha (Nicht gespeichert)' })).toBeInTheDocument()
  })

  it('renders the badge only when > 0', () => {
    setup('a')
    expect(screen.getByText('7')).toBeInTheDocument()
  })

  it('uses roving tabindex (only the active tab is in the tab sequence)', () => {
    setup('a')
    const tabs = screen.getAllByRole('tab')
    expect(tabs[0]).toHaveAttribute('tabindex', '0')
    expect(tabs[1]).toHaveAttribute('tabindex', '-1')
  })

  it('activates a tab on click', async () => {
    const user = userEvent.setup()
    const { onChange } = setup('a')

    await user.click(screen.getByRole('tab', { name: /Bravo/ }))
    expect(onChange).toHaveBeenCalledWith('b')
  })

  it('moves activation with ArrowRight / ArrowLeft (wraps at edges)', async () => {
    const user = userEvent.setup()
    const { onChange } = setup('a')

    screen.getByRole('tab', { name: /Alpha/ }).focus()
    await user.keyboard('{ArrowRight}')
    expect(onChange).toHaveBeenLastCalledWith('b')

    onChange.mockClear()
    await user.keyboard('{ArrowLeft}')
    expect(onChange).toHaveBeenLastCalledWith('a')

    onChange.mockClear()
    await user.keyboard('{ArrowLeft}')
    expect(onChange).toHaveBeenLastCalledWith('b')
  })

  it('jumps to the first/last tab with Home / End', async () => {
    const user = userEvent.setup()
    const { onChange } = setup('a')

    screen.getByRole('tab', { name: /Alpha/ }).focus()
    await user.keyboard('{End}')
    expect(onChange).toHaveBeenLastCalledWith('b')

    onChange.mockClear()
    await user.keyboard('{Home}')
    expect(onChange).toHaveBeenLastCalledWith('a')
  })
  describe('scrolling the strip to the active tab', () => {
    // jsdom kennt kein Layout: drei Tabs à 120 px in einem 299 px breiten Streifen.
    const WIDE_TABS = [
      { id: 'a' as const, label: 'Alpha', icon: Info },
      { id: 'b' as const, label: 'Bravo', icon: Info },
      { id: 'c' as const, label: 'Charlie', icon: Info }
    ]
    const LAYOUT = {
      offsetLeft: (el: HTMLElement) =>
        Array.from(el.parentElement?.children ?? []).indexOf(el) * 120,
      offsetWidth: () => 120,
      clientWidth: () => 299
    }
    const originals = Object.keys(LAYOUT).map(
      (name) => [name, Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)] as const
    )

    const stubLayout = (): void => {
      for (const [name, read] of Object.entries(LAYOUT)) {
        Object.defineProperty(HTMLElement.prototype, name, {
          configurable: true,
          get(this: HTMLElement) {
            return read(this)
          }
        })
      }
    }

    afterEach(() => {
      for (const [name, descriptor] of originals) {
        if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor)
        else Reflect.deleteProperty(HTMLElement.prototype, name)
      }
    })

    const tabsWith = (activeId: 'a' | 'b' | 'c'): React.JSX.Element => (
      <SecondaryTabs
        tabs={WIDE_TABS}
        activeId={activeId}
        onChange={vi.fn()}
        ariaLabel="Test tabs"
        idPrefix="t"
      />
    )

    it('brings a cut-off last tab fully into view', () => {
      stubLayout()
      const { rerender } = render(tabsWith('a'))

      rerender(tabsWith('c'))
      expect(screen.getByRole('tablist').scrollLeft).toBe(69)
    })

    it('scrolls back to the start for the first tab', () => {
      stubLayout()
      const { rerender } = render(tabsWith('c'))

      rerender(tabsWith('a'))
      expect(screen.getByRole('tablist').scrollLeft).toBe(0)
    })

    it('leaves the scroll position alone when the tab is already fully visible', () => {
      stubLayout()
      const { rerender } = render(tabsWith('a'))
      screen.getByRole('tablist').scrollLeft = 30

      rerender(tabsWith('b'))
      expect(screen.getByRole('tablist').scrollLeft).toBe(30)
    })

    const arrow = (side: 'links' | 'rechts'): HTMLElement | null =>
      document.querySelector<HTMLElement>(`[data-tooltip="Weitere Tabs ${side}"]`)

    it('marks only the side that has more tabs', () => {
      stubLayout()
      render(tabsWith('a'))
      expect(arrow('links')).toBeNull()
      expect(arrow('rechts')).not.toBeNull()

      const strip = screen.getByRole('tablist')
      strip.scrollLeft = 69
      fireEvent.scroll(strip)
      expect(arrow('links')).not.toBeNull()
      expect(arrow('rechts')).toBeNull()
    })

    it('shows no arrow when all tabs fit', () => {
      stubLayout()
      render(
        <SecondaryTabs
          tabs={WIDE_TABS.slice(0, 2)}
          activeId="a"
          onChange={vi.fn()}
          ariaLabel="Test tabs"
          idPrefix="t"
        />
      )
      expect(arrow('links')).toBeNull()
      expect(arrow('rechts')).toBeNull()
    })

    it('scrolls with the arrows without selecting a tab or joining the tab order', async () => {
      stubLayout()
      const onChange = vi.fn()
      render(
        <SecondaryTabs
          tabs={WIDE_TABS}
          activeId="a"
          onChange={onChange}
          ariaLabel="Test tabs"
          idPrefix="t"
        />
      )
      const user = userEvent.setup()
      expect(arrow('rechts')).toHaveAttribute('tabindex', '-1')

      await user.click(arrow('rechts')!)
      expect(screen.getByRole('tablist').scrollLeft).toBe(69)
      await user.click(arrow('links')!)
      expect(screen.getByRole('tablist').scrollLeft).toBe(0)
      expect(onChange).not.toHaveBeenCalled()
    })

    it('keeps a selected middle tab clear of the arrows', () => {
      stubLayout()
      const { rerender } = render(tabsWith('c'))
      screen.getByRole('tablist').scrollLeft = 110

      rerender(tabsWith('b'))
      expect(screen.getByRole('tablist').scrollLeft).toBe(88)
    })
  })
})
