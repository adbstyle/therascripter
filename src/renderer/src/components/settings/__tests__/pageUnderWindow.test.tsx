/** Was von der Seite unter dem Einstellungsfenster stehen bleibt oder nicht. */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useCallback, useState } from 'react'
import { SettingsHost } from '../SettingsHost'
import { ChipActionMenu } from '../../editor/ChipActionMenu'
import { SpeakerPicker } from '../../speakers/SpeakerPicker'
import { UpdateChip } from '../../shell/ShellHints'
import { DialogShell } from '../../DialogShell'
import { renderWithProviders } from '../../../test/renderWithProviders'
import { createMockApi, emitApiEvent } from '../../../test/mockApi'
import {
  _resetSettingsWindowForTests,
  openSettings,
  settingsWindow
} from '../../../stores/settingsWindow'

const openViaMenu = (): void => act(() => emitApiEvent(window.api, 'nav.onOpenSettings'))

beforeEach(() => {
  _resetSettingsWindowForTests()
  window.api = createMockApi()
})

describe('Popover der Seite beim Öffnen der Einstellungen', () => {
  it('Platzhalter-Menü schliesst sich, Enter ändert nichts mehr', async () => {
    const onUndo = vi.fn()
    const onClose = vi.fn()
    function Page(): React.JSX.Element {
      const [open, setOpen] = useState(true)
      const close = useCallback((reason: string) => {
        onClose(reason)
        setOpen(false)
      }, [])
      return (
        <>
          {open && (
            <ChipActionMenu
              anchorRect={new DOMRect(0, 0, 10, 10)}
              entityId="person-1"
              entityType="PERSON"
              entityNumber={1}
              entitySource="ner"
              original="Anna"
              occurrenceCount={1}
              onUndo={onUndo}
              onChangeType={vi.fn()}
              onAddToBlocklist={vi.fn()}
              onClose={close}
            />
          )}
        </>
      )
    }
    renderWithProviders(
      <>
        <Page />
        <SettingsHost />
      </>
    )
    const user = userEvent.setup()
    openViaMenu()

    expect(screen.queryByRole('menu')).toBeNull()
    expect(onClose).toHaveBeenCalledExactlyOnceWith('superseded')
    expect(screen.getByRole('dialog', { name: 'Einstellungen' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onUndo).not.toHaveBeenCalled()
  })

  it('ein stehen gebliebenes Menü nimmt keine Tasten an', async () => {
    const onUndo = vi.fn()
    renderWithProviders(
      <ChipActionMenu
        anchorRect={new DOMRect(0, 0, 10, 10)}
        entityId="person-1"
        entityType="PERSON"
        entityNumber={1}
        entitySource="ner"
        original="Anna"
        occurrenceCount={1}
        onUndo={onUndo}
        onChangeType={vi.fn()}
        onAddToBlocklist={vi.fn()}
        onClose={vi.fn()}
      />
    )
    act(() => openSettings())
    await userEvent.setup().keyboard('{Enter}')
    expect(onUndo).not.toHaveBeenCalled()
  })

  it('die Sprecher-Auswahl schliesst sich ohne den Fokus zurückzugeben', () => {
    const onClose = vi.fn()
    const anchor = document.body.appendChild(document.createElement('button'))
    renderWithProviders(
      <SpeakerPicker
        anchor={anchor}
        speakerLabel="Person A"
        assigned={undefined}
        dossierId={null}
        dossierCount={0}
        onSelect={vi.fn()}
        onClose={onClose}
      />
    )
    act(() => openSettings())
    expect(onClose).toHaveBeenCalledWith(false)
    anchor.remove()
  })
})

describe('Update-Chip in der Titelleiste', () => {
  it('wechselt den Bereich nicht, solange ein Dialog im Fenster offen ist', async () => {
    renderWithProviders(
      <>
        <UpdateChip hint="Update bereit" />
        <DialogShell ariaLabel="Begriff hinzufügen" onDismiss={vi.fn()}>
          <input aria-label="Begriff" />
        </DialogShell>
      </>
    )
    act(() => openSettings('sperrliste'))
    await userEvent.setup().click(screen.getByRole('button', { name: 'Update bereit' }))
    expect(settingsWindow.get().section).toBe('sperrliste')
  })
})
