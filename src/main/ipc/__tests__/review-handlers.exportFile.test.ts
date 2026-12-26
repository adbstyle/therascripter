import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

const home = vi.hoisted(() => ({ path: '' }))
vi.mock('electron', () => ({
  clipboard: {},
  ipcMain: { handle: vi.fn() },
  app: { getPath: () => home.path },
  BrowserWindow: { getAllWindows: () => [] }
}))

import { registerReviewHandlers } from '../review-handlers'
import {
  notifyDossiersChanged,
  notifyExportOutdated,
  notifyNotesChanged,
  notifySessionsChanged
} from '../../services/ChangeEvents'
import { markdownExportDir, putMarkdownFileOnClipboard } from '../../services/MarkdownExport'

describe('registerReviewHandlers — Lebensdauer der kopierten Datei', () => {
  beforeEach(() => {
    home.path = mkdtempSync(join(tmpdir(), 'review-export-test-'))
  })
  afterEach(() => {
    rmSync(home.path, { recursive: true, force: true })
  })

  it('verbindet Löschen und überholte Angaben mit dem Export-Ordner', async () => {
    registerReviewHandlers()
    for (const change of [
      () => notifySessionsChanged(['s1']),
      () => notifyDossiersChanged(['d1']),
      () => notifyExportOutdated('sessionIds', ['s1']),
      () => notifyExportOutdated('dossierIds', ['d1']),
      () => notifyNotesChanged(['n1']),
      () => notifyExportOutdated('noteIds', ['n1'])
    ]) {
      const sources = { sessionIds: ['s1'], dossierIds: ['d1'], noteIds: ['n1'] }
      await putMarkdownFileOnClipboard(
        { fileName: 'Sitzung.md', markdown: 'Text', sources },
        markdownExportDir(),
        { clear: vi.fn(), writeBuffer: vi.fn() },
        () => true
      )
      expect(existsSync(markdownExportDir())).toBe(true)
      change()
      expect(existsSync(markdownExportDir())).toBe(false)
    }
  })
})
