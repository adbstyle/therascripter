import { describe, it, expect, vi } from 'vitest'
import { render } from '@testing-library/react'
import { PageScroll } from '../../components/shell/PageScroll'
import {
  STICKY_HEADING_PX,
  pruneScrollPositions,
  useScrollRestoration
} from '../useScrollRestoration'

function Page({ ready, stickyTop }: { ready: boolean; stickyTop?: number }): React.JSX.Element {
  useScrollRestoration(ready, { stickyTop })
  return (
    <div>
      <div data-session-id="s1">Karte 1</div>
      <div data-session-id="s2">Karte 2</div>
    </div>
  )
}

function renderPage(options: {
  entryId?: number
  anchorId?: string
  positions?: Map<number, number>
  ready?: boolean
}) {
  const positions = options.positions ?? new Map<number, number>()
  const utils = render(
    <PageScroll entryId={options.entryId ?? 1} anchorId={options.anchorId} positions={positions}>
      <Page ready={options.ready ?? true} />
    </PageScroll>
  )
  return { ...utils, positions, container: utils.getByTestId('page-scroll') }
}

describe('useScrollRestoration', () => {
  it('merkt sich die Scroll-Position pro Verlaufseintrag', () => {
    const { container, positions } = renderPage({ entryId: 7 })
    container.scrollTop = 420
    container.dispatchEvent(new Event('scroll'))
    expect(positions.get(7)).toBe(420)
  })

  it('stellt die Position erst wieder her, wenn die Daten geladen sind', () => {
    const positions = new Map([[3, 250]])
    const { container, rerender } = renderPage({ entryId: 3, positions, ready: false })
    expect(container.scrollTop).toBe(0)

    rerender(
      <PageScroll entryId={3} anchorId={undefined} positions={positions}>
        <Page ready />
      </PageScroll>
    )
    expect(container.scrollTop).toBe(250)
  })

  it('hebt die Herkunftskarte hervor und holt sie nur ins Bild, wenn sie verdeckt ist', () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView

    // jsdom kennt keine Masse: Container 0–500, Karte darin unter der Überschrift
    const original = Element.prototype.getBoundingClientRect
    const cardAt = (cardTop: number) =>
      function (this: Element) {
        const isCard = (this as HTMLElement).dataset?.sessionId === 's2'
        const top = isCard ? cardTop : 0
        return { top, bottom: top + (isCard ? 60 : 500) } as DOMRect
      }
    Element.prototype.getBoundingClientRect = cardAt(100)

    // Sichtbar: nur Hervorhebung, kein Sprung
    const visible = renderPage({ anchorId: 's2' })
    const card = visible.getByText('Karte 2')
    expect(card.classList.contains('session-highlight')).toBe(true)
    expect(scrollIntoView).not.toHaveBeenCalled()
    visible.unmount()

    // Verdeckt (unterhalb des Containers): Sprung in die Mitte
    Element.prototype.getBoundingClientRect = cardAt(900)
    try {
      const hidden = renderPage({ anchorId: 's2' })
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'instant' })
      expect(hidden.getByText('Karte 2').classList.contains('session-highlight')).toBe(true)
    } finally {
      Element.prototype.getBoundingClientRect = original
    }
  })

  it('ohne klebende Überschrift gilt eine Karte nahe am oberen Rand als sichtbar', () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const original = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const isCard = (this as HTMLElement).dataset?.sessionId === 's2'
      return { top: isCard ? 10 : 0, bottom: isCard ? 70 : 500 } as DOMRect
    }
    try {
      renderPage({ anchorId: 's2' })
      expect(scrollIntoView).not.toHaveBeenCalled()
    } finally {
      Element.prototype.getBoundingClientRect = original
    }
  })

  it('holt eine Karte unter der klebenden Überschrift ins Bild', () => {
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    const original = Element.prototype.getBoundingClientRect
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const isCard = (this as HTMLElement).dataset?.sessionId === 's2'
      return { top: isCard ? 10 : 0, bottom: isCard ? 70 : 500 } as DOMRect
    }
    try {
      render(
        <PageScroll entryId={1} anchorId="s2" positions={new Map()}>
          <Page ready stickyTop={STICKY_HEADING_PX} />
        </PageScroll>
      )
      expect(scrollIntoView).toHaveBeenCalled()
    } finally {
      Element.prototype.getBoundingClientRect = original
    }
  })

  it('räumt die Hervorhebung nach der Animation', () => {
    const { getByText } = renderPage({ anchorId: 's1' })
    const card = getByText('Karte 1')
    card.dispatchEvent(new Event('animationend'))
    expect(card.classList.contains('session-highlight')).toBe(false)
  })

  it('meldet den eingelösten Anker genau einmal', () => {
    const onAnchorConsumed = vi.fn()
    const positions = new Map<number, number>()
    const { rerender } = render(
      <PageScroll
        entryId={4}
        anchorId="s1"
        positions={positions}
        onAnchorConsumed={onAnchorConsumed}
      >
        <Page ready />
      </PageScroll>
    )
    rerender(
      <PageScroll
        entryId={4}
        anchorId={undefined}
        positions={positions}
        onAnchorConsumed={onAnchorConsumed}
      >
        <Page ready />
      </PageScroll>
    )
    expect(onAnchorConsumed).toHaveBeenCalledTimes(1)
    expect(onAnchorConsumed).toHaveBeenCalledWith(4)
  })
})

describe('pruneScrollPositions', () => {
  it('entfernt Positionen von Einträgen, die nicht mehr im Verlauf sind', () => {
    const positions = new Map([
      [1, 100],
      [2, 200],
      [3, 300]
    ])
    pruneScrollPositions(positions, [1, 3, 4])
    expect([...positions.entries()]).toEqual([
      [1, 100],
      [3, 300]
    ])
  })
})
