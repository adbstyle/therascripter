import { existsSync } from 'fs'
import { join } from 'path'
import { app } from 'electron'

/**
 * Path of the Vision OCR helper, null when it is missing. The packaged app uses
 * only the bundled program: a development checkout on the same Mac must not
 * shadow it (as in all other resolvers).
 */
export function visionOcrBinaryPath(): string | null {
  const path = app.isPackaged
    ? join(process.resourcesPath, 'bin', 'vision-ocr')
    : join(app.getAppPath(), 'resources', 'bin', 'vision-ocr')
  return existsSync(path) ? path : null
}
