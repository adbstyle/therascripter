import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  mkdirSync
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { pathToFileURL } from 'url'

vi.mock('electron', () => ({ clipboard: {}, ipcMain: { handle: vi.fn() } }))
vi.mock('../../db/connection', () => ({ getDatabase: vi.fn(), getDataDir: vi.fn() }))
vi.mock('../../services/ReviewService', () => ({ ReviewService: vi.fn() }))

import {
  clearExportOfDeletedSessions,
  putMarkdownFileOnClipboard
} from '../../services/MarkdownExport'
import { exportMarkdownFileToClipboard } from '../review-handlers'

let base: string
let exportDir: string

function board() {
  return { clear: vi.fn(), writeBuffer: vi.fn(), writeText: vi.fn() }
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'therascript-md-export-'))
  exportDir = join(base, 'export')
})

afterEach(() => {
  rmSync(base, { recursive: true, force: true })
})

describe('exportMarkdownFileToClipboard (#246)', () => {
  it('writes the file and puts only its file URL on the clipboard', async () => {
    const b = board()
    await exportMarkdownFileToClipboard(
      { sessionId: 's1', fileName: 'Erstgespräch mit [PERSON 1].md', markdown: '# Titel\n' },
      exportDir,
      b
    )

    const filePath = join(exportDir, 'Erstgespräch mit [PERSON 1].md')
    expect(readFileSync(filePath, 'utf8')).toBe('# Titel\n')
    expect(statSync(filePath).mode & 0o777).toBe(0o600)
    expect(b.clear).toHaveBeenCalledBefore(b.writeBuffer)
    expect(b.writeBuffer).toHaveBeenCalledTimes(1)
    const [format, buffer] = b.writeBuffer.mock.calls[0]
    expect(format).toBe('public.file-url')
    expect(buffer.toString('utf8')).toBe(pathToFileURL(filePath).href)
    expect(buffer.toString('utf8')).toContain('%20')
    expect(b.writeText).not.toHaveBeenCalled()
  })

  it('keeps only the latest export in the folder', async () => {
    mkdirSync(exportDir)
    writeFileSync(join(exportDir, 'Alt.md'), 'alt')
    await exportMarkdownFileToClipboard(
      { sessionId: 's1', fileName: 'Neu.md', markdown: 'neu' },
      exportDir,
      board()
    )
    expect(readdirSync(exportDir)).toEqual(['Neu.md'])
  })

  it('removes the file with its session, not with another one', async () => {
    await exportMarkdownFileToClipboard(
      { sessionId: 's9', fileName: 'a.md', markdown: '' },
      exportDir,
      board()
    )
    clearExportOfDeletedSessions(['s1'], exportDir)
    expect(readdirSync(exportDir)).toEqual(['a.md'])
    clearExportOfDeletedSessions(['s1', 's9'], exportDir)
    expect(() => readdirSync(exportDir)).toThrow()
  })

  it('keeps a later dossier file (#247) when the session exported before is deleted', async () => {
    await exportMarkdownFileToClipboard(
      { sessionId: 's9', fileName: 'a.md', markdown: '' },
      exportDir,
      board()
    )
    await putMarkdownFileOnClipboard(
      { fileName: 'Patientendossier.md', markdown: '' },
      exportDir,
      board()
    )
    clearExportOfDeletedSessions(['s9'], exportDir)
    expect(readdirSync(exportDir)).toEqual(['Patientendossier.md'])
  })

  it('rejects a name longer than 255 UTF-8 bytes', async () => {
    const fileName = `${'ä'.repeat(127)}.md`
    await expect(
      exportMarkdownFileToClipboard({ sessionId: 's1', fileName, markdown: '' }, exportDir, board())
    ).rejects.toThrow()
  })

  it.each(['../x.md', 'a/b.md', '.versteckt.md', 'a:b.md', 'kein-markdown.txt', '.md'])(
    'rejects file name %j and touches nothing',
    async (fileName) => {
      const b = board()
      await expect(
        exportMarkdownFileToClipboard({ sessionId: 's1', fileName, markdown: 'x' }, exportDir, b)
      ).rejects.toThrow()
      expect(b.clear).not.toHaveBeenCalled()
      expect(() => readdirSync(exportDir)).toThrow()
    }
  )
})
