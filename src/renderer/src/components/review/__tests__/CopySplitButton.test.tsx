import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CopySplitButton } from '../ItemHeader'
import type { ViewMode } from '../../../../../shared/types/ViewMode'

function setup(viewMode: ViewMode = 'pseudonymized') {
  const onCopyText = vi.fn()
  const onCopyFile = vi.fn()
  render(
    <CopySplitButton
      viewMode={viewMode}
      textLabel="Text kopieren"
      onCopyText={onCopyText}
      fileLabel="Text als Datei kopieren"
      onCopyFile={onCopyFile}
    />
  )
  return {
    user: userEvent.setup(),
    onCopyText,
    onCopyFile,
    text: screen.getByRole('button', { name: 'Text kopieren' }),
    arrow: screen.getByRole('button', { name: 'Kopieroptionen' })
  }
}

const item = (name: string): HTMLElement => screen.getByRole('menuitem', { name })

describe('CopySplitButton', () => {
  it('kopiert links sofort den Text, ohne das Menü zu öffnen', async () => {
    const { user, onCopyText, onCopyFile, text } = setup()
    await user.click(text)
    expect(onCopyText).toHaveBeenCalledTimes(1)
    expect(onCopyFile).not.toHaveBeenCalled()
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('hat zwei verschiedene Tooltips', () => {
    const { text, arrow } = setup()
    expect(text.dataset.tooltip).toBe('Text kopieren')
    expect(arrow.dataset.tooltip).toBe('Kopieroptionen')
  })

  it('führt aus dem Menü beide Einträge aus und schliesst es', async () => {
    const { user, onCopyText, onCopyFile, arrow } = setup()
    await user.click(arrow)
    await user.click(item('Text kopieren'))
    expect(onCopyText).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()

    await user.click(arrow)
    await user.click(item('Text als Datei kopieren'))
    expect(onCopyFile).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(arrow).toHaveFocus()
  })

  it('schliesst mit Esc, ohne dass das Fenster die Taste sieht', async () => {
    const { user, arrow } = setup()
    const onWindowKey = vi.fn()
    await user.click(arrow)
    window.addEventListener('keydown', onWindowKey)
    await user.keyboard('{Escape}')
    window.removeEventListener('keydown', onWindowKey)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(arrow).toHaveFocus()
    expect(onWindowKey).not.toHaveBeenCalled()
  })

  it('wechselt mit den Pfeiltasten zwischen den Einträgen', async () => {
    const { user, arrow } = setup()
    await user.click(arrow)
    expect(item('Text kopieren')).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(item('Text als Datei kopieren')).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(item('Text kopieren')).toHaveFocus()
    await user.keyboard('{ArrowUp}')
    expect(item('Text als Datei kopieren')).toHaveFocus()
  })

  it('färbt in Klartext beide Hälften', () => {
    const { text, arrow } = setup('plain')
    expect(text).toHaveClass('bg-warning-bg', 'border', 'border-warning-border')
    expect(arrow).toHaveClass('bg-warning-bg', 'border', 'border-warning-border')
  })

  it('hat pseudonymisiert weder Rahmen noch Fläche in Ruhe', () => {
    const { text, arrow } = setup()
    for (const half of [text, arrow]) {
      expect(half.className.split(' ').filter((c) => /^(border|bg-)/.test(c))).toEqual([])
    }
  })

  it('füllt bei offenem Menü beide Hälften, den Pfeil stärker', async () => {
    const { user, text, arrow } = setup()
    await user.click(arrow)
    expect(text).toHaveClass('bg-surface-2')
    expect(arrow).toHaveClass('bg-surface-3')
  })
})
