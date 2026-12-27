import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { NestedPageScroll, PageScroll } from '../PageScroll'
import { useScrollRestoration } from '../../../navigation/useScrollRestoration'

function Page(): React.JSX.Element {
  useScrollRestoration(true)
  return <p>Inhalt</p>
}

describe('NestedPageScroll (#290)', () => {
  it('merkt und stellt die Position je Verlaufseintrag im inneren Bereich her', () => {
    const positions = new Map<number, number>()
    const view = (): React.JSX.Element => (
      <PageScroll entryId={3} anchorId={undefined} positions={positions} onAnchorConsumed={vi.fn()}>
        <NestedPageScroll className="flex-1">
          <Page />
        </NestedPageScroll>
      </PageScroll>
    )
    const first = render(view())
    const scroll = screen.getByTestId('page-content-scroll')
    scroll.scrollTop = 400
    fireEvent.scroll(scroll)
    expect(positions.get(3)).toBe(400)
    first.unmount()

    render(view())
    expect(screen.getByTestId('page-content-scroll').scrollTop).toBe(400)
  })
})
