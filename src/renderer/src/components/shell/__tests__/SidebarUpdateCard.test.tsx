import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SidebarUpdateCard from '../SidebarUpdateCard'
import { RecordingContext, type RecordingState } from '../../../contexts/recording'
import { createMockApi, emitApiEvent, IDLE_APP_UPDATE } from '../../../test/mockApi'
import { _resetSettingsWindowForTests, settingsWindow } from '../../../stores/settingsWindow'
import type { AppUpdateState } from '../../../../../shared/types/AppUpdate'

const ready: Partial<AppUpdateState> = { phase: 'ready', version: '0.14.0' }

async function show(
  state: Partial<AppUpdateState>,
  recording: Partial<RecordingState> = {}
): Promise<void> {
  window.api.appUpdate.getState = vi.fn().mockResolvedValue({ ...IDLE_APP_UPDATE, ...state })
  const value = { isRecording: false, isStarting: false, ...recording } as RecordingState
  render(
    <RecordingContext.Provider value={value}>
      <SidebarUpdateCard />
    </RecordingContext.Provider>
  )
  await act(async () => {})
}

beforeEach(() => {
  _resetSettingsWindowForTests()
  window.api = createMockApi()
  window.api.appUpdate.install = vi.fn().mockResolvedValue({ status: 'installing' })
})

describe('SidebarUpdateCard', () => {
  it.each(['idle', 'downloading'] as const)('zeigt in der Phase %s nichts', async (phase) => {
    await show({ phase })
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('installiert ein bereitliegendes Update und meldet den Neustart', async () => {
    await show(ready)
    const card = screen.getByRole('button', {
      name: 'Update installieren Version 0.14.0 · startet neu'
    })
    await userEvent.click(card)
    expect(window.api.appUpdate.install).toHaveBeenCalledOnce()
    const restarting = screen.getByRole('button', { name: 'Wird neu gestartet …' })
    expect(restarting).toHaveAttribute('aria-disabled', 'true')
  })

  it('nennt ein reines Modell-Update', async () => {
    await show({ phase: 'ready' })
    expect(
      screen.getByRole('button', { name: 'Update installieren Modell-Update · startet neu' })
    ).toBeInTheDocument()
  })

  it.each([{ status: 'not-ready' }, null])(
    'bleibt nach dem Ergebnis %o im normalen Zustand',
    async (result) => {
      window.api.appUpdate.install = result
        ? vi.fn().mockResolvedValue(result)
        : vi.fn().mockRejectedValue(new Error('x'))
      await show(ready)
      await userEvent.click(screen.getByRole('button', { name: /^Update installieren/ }))
      expect(screen.getByRole('button', { name: /^Update installieren/ })).toBeInTheDocument()
    }
  )

  it.each([{ isRecording: true }, { isStarting: true }])(
    'installiert nicht während %o',
    async (recording) => {
      await show(ready, recording)
      const card = screen.getByRole('button', { name: 'Update bereit Nach der Aufnahme möglich' })
      expect(card).toHaveAttribute('aria-disabled', 'true')
      await userEvent.click(card)
      expect(window.api.appUpdate.install).not.toHaveBeenCalled()
    }
  )

  it('zeigt eine vorgemerkte Installation, sobald der Zustand sie meldet', async () => {
    window.api.appUpdate.install = vi
      .fn()
      .mockResolvedValue({ status: 'pending', reason: 'processing' })
    await show(ready)
    await userEvent.click(screen.getByRole('button', { name: /^Update installieren/ }))
    act(() =>
      emitApiEvent(window.api, 'appUpdate.onState', {
        ...IDLE_APP_UPDATE,
        ...ready,
        installPending: true
      })
    )
    const card = screen.getByRole('button', {
      name: 'Update vorgemerkt Startet neu, sobald nichts mehr läuft'
    })
    expect(card).toHaveAttribute('aria-disabled', 'true')
  })

  it('zeigt nach gescheiterter Installation erst die Meldung, statt neu zu starten', async () => {
    await show({ ...ready, message: 'Die Installation von Version 0.14.0 ist nicht gelungen.' })
    await userEvent.click(
      screen.getByRole('button', { name: 'Installation nicht gelungen Ansehen' })
    )
    expect(settingsWindow.get()).toEqual({ open: true, section: 'updates' })
    expect(window.api.appUpdate.install).not.toHaveBeenCalled()
  })

  it.each([
    [{ phase: 'available', version: '0.14.0' }, 'Update verfügbar Version 0.14.0 ansehen'],
    [{ phase: 'unsupported', manualVersion: '0.15.0' }, 'Update verfügbar Version 0.15.0 ansehen'],
    [{ phase: 'available' }, 'Update verfügbar Modell-Update ansehen']
  ] as const)('führt bei %o zu Einstellungen → Updates', async (state, name) => {
    await show(state)
    await userEvent.click(screen.getByRole('button', { name }))
    expect(settingsWindow.get()).toEqual({ open: true, section: 'updates' })
    expect(window.api.appUpdate.install).not.toHaveBeenCalled()
  })
})
