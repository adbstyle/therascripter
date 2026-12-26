import { BrowserWindow, ipcMain } from 'electron'
import type { z } from 'zod'
import { requestRendererFlush, type FlushOutcome } from '../services/PendingEditsFlush'

export function sendToRenderer(channel: string, data?: unknown): void {
  const windows = BrowserWindow.getAllWindows()
  for (const win of windows) {
    win.webContents.send(channel, data)
  }
}

/**
 * Der Renderer speichert ausstehende Änderungen (höchstens 3 s, wirft nie).
 * Beim Beenden und bevor eine KI-Anwendung schreibt (#263).
 */
export function flushRendererEdits(): Promise<FlushOutcome> {
  return requestRendererFlush({
    getTargets: () =>
      BrowserWindow.getAllWindows().map((win) => ({
        isDestroyed: () => win.isDestroyed() || win.webContents.isDestroyed(),
        send: (channel, requestId) => win.webContents.send(channel, requestId)
      })),
    replies: ipcMain
  })
}

/**
 * Zod-Validierung für IPC-Payloads mit kanal-präfixierter deutscher
 * Fehlermeldung. War verbatim dupliziert in model-catalog-handlers und
 * pipeline-handlers — hier der gemeinsame Ort für alle Handler.
 */
export function validateIpc<T>(schema: z.ZodType<T>, payload: unknown, channel: string): T {
  const parsed = schema.safeParse(payload)
  if (!parsed.success) {
    throw new Error(`IPC ${channel}: ungültige Argumente: ${parsed.error.message}`)
  }
  return parsed.data
}
