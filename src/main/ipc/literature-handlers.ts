import { BrowserWindow, dialog, ipcMain } from 'electron'
import { LITERATURE_FORMATS } from '../../shared/literature-config'
import {
  LiteratureIdSchema,
  LiteratureImportSchema,
  LiteratureUpdateSchema
} from '../../shared/validation/literature-schemas'
import type { LiteratureImport } from '../literature/LiteratureImport'
import type { LiteratureService } from '../literature/LiteratureService'
import { validateIpc } from '../utils/ipc-helpers'

// IPC of the Fachliteratur (#278). No answer contains a path, except the file
// dialog, which returns what the user just chose.

export interface LiteratureHandlerDeps {
  service: Pick<
    LiteratureService,
    'list' | 'get' | 'text' | 'update' | 'openOriginal' | 'delete' | 'retry'
  >
  importer: Pick<LiteratureImport, 'import'>
}

export function registerLiteratureHandlers({ service, importer }: LiteratureHandlerDeps): void {
  const workId = (args: unknown, channel: string): string =>
    validateIpc(LiteratureIdSchema, args, channel).workId

  ipcMain.handle('literature:list', () => service.list())
  ipcMain.handle('literature:get', (_event, args: unknown) =>
    service.get(workId(args, 'literature:get'))
  )
  ipcMain.handle('literature:text', (_event, args: unknown) =>
    service.text(workId(args, 'literature:text'))
  )
  ipcMain.handle('literature:showImportDialog', async () => {
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const { name, extensions } = LITERATURE_FORMATS
    const result = await dialog.showOpenDialog(window, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name, extensions: [...extensions] }],
      message: 'Fachliteratur auswählen'
    })
    return result.canceled ? [] : result.filePaths
  })
  ipcMain.handle('literature:import', (_event, args: unknown) =>
    importer.import(validateIpc(LiteratureImportSchema, args, 'literature:import').filePaths)
  )
  ipcMain.handle('literature:update', (_event, args: unknown) => {
    const { workId, patch } = validateIpc(LiteratureUpdateSchema, args, 'literature:update')
    return service.update(workId, patch)
  })
  ipcMain.handle('literature:openOriginal', (_event, args: unknown) =>
    service.openOriginal(workId(args, 'literature:openOriginal'))
  )
  ipcMain.handle('literature:delete', (_event, args: unknown) =>
    service.delete(workId(args, 'literature:delete'))
  )
  ipcMain.handle('literature:retry', (_event, args: unknown) =>
    service.retry(workId(args, 'literature:retry'))
  )
}
