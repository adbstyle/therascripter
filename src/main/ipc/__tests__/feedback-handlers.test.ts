import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

const handlers = vi.hoisted(() => new Map<string, (event: unknown, args?: unknown) => unknown>())
const openExternal = vi.hoisted(() => vi.fn())

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (event: unknown, args?: unknown) => unknown) =>
      handlers.set(channel, fn)
  },
  app: { getVersion: () => '0.13.0' },
  shell: { openExternal }
}))
vi.mock('../../utils/systemInfo', () => ({
  getSystemInfo: () => ({ osVersion: '26.2', chip: 'Apple M3', totalMemoryGB: 16 })
}))

import { registerFeedbackHandlers } from '../feedback-handlers'

const input = { kind: 'problem', text: 'GEHEIMTEXT', includeTechnicalInfo: true }
const compose = (args: unknown): Promise<unknown> =>
  handlers.get('feedback:compose')!(null, args) as Promise<unknown>

describe('feedback:compose', () => {
  const logs = ['log', 'info', 'warn', 'error', 'debug'] as const
  let spies: ReturnType<typeof vi.spyOn>[]

  beforeEach(() => {
    handlers.clear()
    openExternal.mockReset().mockResolvedValue(undefined)
    spies = logs.map((level) => vi.spyOn(console, level).mockImplementation(() => {}))
    registerFeedbackHandlers()
  })

  afterEach(() => {
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled()
      spy.mockRestore()
    }
  })

  it('übergibt die E-Mail mit festem Empfänger und den Angaben des Main-Prozesses', async () => {
    await expect(compose(input)).resolves.toEqual({ status: 'handed-over' })

    const url = openExternal.mock.calls[0][0] as string
    expect(url.startsWith('mailto:therascript.flatworm325@passmail.com?subject=')).toBe(true)
    expect(decodeURIComponent(url)).toContain(
      'TheraScript 0.13.0 · macOS 26.2 · Apple M3 · 16 GB RAM'
    )
  })

  it('meldet «failed», wenn sich kein E-Mail-Programm öffnen lässt — ohne Log', async () => {
    openExternal.mockRejectedValue(new Error('mailto:…GEHEIMTEXT'))

    await expect(compose(input)).resolves.toEqual({ status: 'failed' })
  })

  it('meldet «failed» bei einem zerschnittenen Emoji', async () => {
    await expect(compose({ ...input, text: 'a\ud83d' })).resolves.toEqual({ status: 'failed' })
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('lehnt ungültige Eingaben ab, ohne etwas zu öffnen oder den Text zu nennen', async () => {
    for (const bad of [{ ...input, to: 'x@example.com' }, { ...input, text: '' }, null]) {
      const error = await compose(bad).catch((e: Error) => e)
      expect(error).toBeInstanceOf(Error)
      expect((error as Error).message).not.toContain('GEHEIMTEXT')
    }
    expect(openExternal).not.toHaveBeenCalled()
  })
})
