import { app, ipcMain, shell } from 'electron'
import { FeedbackComposeSchema } from '../../shared/validation/feedback-schemas'
import { buildFeedbackMailto } from '../../shared/utils/feedbackMail'
import type { FeedbackComposeResult } from '../../shared/types/Feedback'
import { getSystemInfo } from '../utils/systemInfo'
import { validateIpc } from '../utils/ipc-helpers'

export function registerFeedbackHandlers(): void {
  ipcMain.handle(
    'feedback:compose',
    async (_event, args: unknown): Promise<FeedbackComposeResult> => {
      const input = validateIpc(FeedbackComposeSchema, args, 'feedback:compose')
      try {
        await shell.openExternal(
          buildFeedbackMailto(input, { version: app.getVersion(), ...getSystemInfo() })
        )
        return { status: 'handed-over' }
      } catch {
        // Nie Fehlermeldung oder URL loggen: beide können den Feedback-Text enthalten
        return { status: 'failed' }
      }
    }
  )
}
