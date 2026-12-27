import { act, fireEvent, render, screen } from '@testing-library/react'
import { SHOW_DELAY_MS, TooltipHost } from '../TooltipHost'
import { tooltip } from '../tooltip'

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height } as DOMRect
}

function setup(props: { expanded?: boolean; onKeyDown?: (e: React.KeyboardEvent) => void } = {}): {
  a: HTMLElement
  b: HTMLElement
  other: HTMLElement
} {
  render(
    <div onKeyDown={props.onKeyDown}>
      <button aria-label="Zurück" aria-expanded={props.expanded} {...tooltip('Zurück', '⌘[')}>
        <svg data-testid="icon" />
      </button>
      <button aria-label="Löschen" {...tooltip('Löschen')} />
      <p>sonst</p>
      <TooltipHost />
    </div>
  )
  return {
    a: screen.getByRole('button', { name: 'Zurück' }),
    b: screen.getByRole('button', { name: 'Löschen' }),
    other: screen.getByText('sonst')
  }
}

const bubble = (): HTMLElement | null => screen.queryByTestId('tooltip')
const wait = (ms: number): void => act(() => void vi.advanceTimersByTime(ms))
const hover = (element: HTMLElement): void => {
  fireEvent.pointerOver(element)
}

describe('TooltipHost', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('erscheint nach der Verzögerung mit Kürzel und bleibt für Screenreader verborgen', () => {
    const { a } = setup()
    hover(a)
    wait(SHOW_DELAY_MS - 1)
    expect(bubble()).toBeNull()
    wait(1)
    expect(bubble()).toHaveTextContent('Zurück⌘[')
    expect(bubble()).toHaveAttribute('aria-hidden', 'true')
  })

  it('bleibt beim Wechsel auf das Symbol im Knopf und geht beim Verlassen sofort', () => {
    const { a, other } = setup()
    hover(a)
    wait(SHOW_DELAY_MS)
    hover(screen.getByTestId('icon') as unknown as HTMLElement)
    expect(bubble()).not.toBeNull()
    hover(other)
    expect(bubble()).toBeNull()
  })

  it('geht beim Verlassen des Fensters', () => {
    const { a } = setup()
    hover(a)
    wait(SHOW_DELAY_MS)
    fireEvent.pointerOut(a)
    expect(bubble()).toBeNull()
  })

  it('erscheint beim nächsten Knopf kurz danach sofort, später wieder verzögert', () => {
    const { a, b, other } = setup()
    hover(a)
    wait(SHOW_DELAY_MS)
    hover(b)
    expect(bubble()).toHaveTextContent('Löschen')
    hover(other)
    wait(301)
    hover(a)
    expect(bubble()).toBeNull()
    wait(SHOW_DELAY_MS)
    expect(bubble()).not.toBeNull()
  })

  it('erscheint beim Tab-Fokus sofort, beim Fokus durch das Programm nicht', () => {
    const { a, b } = setup()
    act(() => a.focus())
    expect(bubble()).toBeNull()
    fireEvent.keyDown(a, { key: 'Tab' })
    act(() => b.focus())
    expect(bubble()).toHaveTextContent('Löschen')
    act(() => b.blur())
    expect(bubble()).toBeNull()
    fireEvent.keyDown(a, { key: 'Escape' })
    act(() => a.focus())
    expect(bubble()).toBeNull()
  })

  it('geht beim Klick und bleibt weg, bis der Zeiger den Knopf verlässt', () => {
    const { a, other } = setup()
    hover(a)
    wait(SHOW_DELAY_MS)
    fireEvent.pointerDown(a)
    expect(bubble()).toBeNull()
    hover(a)
    wait(500)
    expect(bubble()).toBeNull()
    hover(other)
    hover(a)
    wait(SHOW_DELAY_MS)
    expect(bubble()).not.toBeNull()
  })

  it('geht bei Esc, ohne die Taste zu schlucken', () => {
    const onKeyDown = vi.fn()
    const { a } = setup({ onKeyDown })
    hover(a)
    wait(SHOW_DELAY_MS)
    const passed = fireEvent.keyDown(a, { key: 'Escape' })
    expect(bubble()).toBeNull()
    expect(passed).toBe(true)
    expect(onKeyDown).toHaveBeenCalledTimes(1)
  })

  it.each(['scroll', 'resize', 'blur'])('geht bei %s', (type) => {
    const { a } = setup()
    hover(a)
    wait(SHOW_DELAY_MS)
    act(() => void window.dispatchEvent(new Event(type)))
    expect(bubble()).toBeNull()
  })

  it('erscheint nicht bei offenem Menü', () => {
    const { a } = setup({ expanded: true })
    hover(a)
    wait(SHOW_DELAY_MS)
    expect(bubble()).toBeNull()
  })

  it('erscheint nicht, wenn der Knopf den Text schon zeigt', () => {
    const { a } = setup()
    Object.defineProperty(a, 'innerText', { value: 'Zurück' })
    hover(a)
    wait(SHOW_DELAY_MS)
    expect(bubble()).toBeNull()
  })

  it('folgt Änderungen am Knopf: Text, Menü offen, entfernt', async () => {
    const { a, b } = setup()
    hover(a)
    wait(SHOW_DELAY_MS)
    await act(async () => a.setAttribute('data-tooltip', 'Weiter'))
    expect(bubble()).toHaveTextContent('Weiter')
    await act(async () => a.setAttribute('aria-expanded', 'true'))
    expect(bubble()).toBeNull()
    hover(b)
    expect(bubble()).not.toBeNull()
    const parent = b.parentElement!
    const next = b.nextSibling
    await act(async () => b.remove())
    expect(bubble()).toBeNull()
    parent.insertBefore(b, next) // React räumt den Knopf selbst wieder ab
  })

  it.each([
    ['mittig darüber', rect(500, 300, 30, 30), '485px', '270px'],
    ['darunter, wenn oben kein Platz ist', rect(500, 7, 30, 30), '485px', '43px'],
    ['nicht näher als 8 px am linken Rand', rect(2, 300, 30, 30), '8px', '270px'],
    ['nicht näher als 8 px am rechten Rand', rect(990, 300, 30, 30), '956px', '270px']
  ])('steht %s', (_name, anchor, left, top) => {
    // Fenster 1024 px breit, Blase 60 × 24
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element
    ) {
      return this.tagName === 'BUTTON' ? anchor : rect(0, 0, 60, 24)
    })
    const { a } = setup()
    hover(a)
    wait(SHOW_DELAY_MS)
    expect(bubble()).toHaveStyle({ left, top })
  })
})
