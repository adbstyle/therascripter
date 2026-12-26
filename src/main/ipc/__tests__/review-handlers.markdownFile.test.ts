import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  existsSync,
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
import { fileURLToPath, pathToFileURL } from 'url'

vi.mock('electron', () => ({ clipboard: {}, ipcMain: { handle: vi.fn() } }))
vi.mock('../../db/connection', () => ({ getDatabase: vi.fn(), getDataDir: vi.fn() }))
vi.mock('../../services/ReviewService', () => ({ ReviewService: vi.fn() }))

import { clearExportOfDeleted, putMarkdownFileOnClipboard } from '../../services/MarkdownExport'
import { exportMarkdownFileToClipboard } from '../review-handlers'

/** Sitzungen, die einem Dossier d1 zugeordnet sind; nichts wurde gelöscht. */
const assignments = {
  listForSession: vi.fn(() => [
    { id: 'd1', firstName: 'Ruth', lastName: 'Gerber', publicId: 'K7QF-2M9X', birthDate: null }
  ]),
  exportSourcesExist: vi.fn(() => true)
}

let base: string
let exportDir: string

/** Dateien im Export-Ordner, je in einem eigenen Unterordner. */
function exportedFiles(): string[] {
  return readdirSync(exportDir).flatMap((sub) => readdirSync(join(exportDir, sub)))
}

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
      assignments,
      exportDir,
      b
    )

    const [subfolder] = readdirSync(exportDir)
    const filePath = join(exportDir, subfolder, 'Erstgespräch mit [PERSON 1].md')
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
      assignments,
      exportDir,
      board()
    )
    expect(exportedFiles()).toEqual(['Neu.md'])
  })

  it.each([
    ['sessionIds', 's9'],
    ['dossierIds', 'd1']
  ] as const)('removes the file when something in it is deleted (%s)', async (kind, id) => {
    await exportMarkdownFileToClipboard(
      { sessionId: 's9', fileName: 'a.md', markdown: '' },
      assignments,
      exportDir,
      board()
    )
    clearExportOfDeleted(kind, ['other'], exportDir)
    expect(exportedFiles()).toEqual(['a.md'])
    clearExportOfDeleted(kind, ['other', id], exportDir)
    expect(existsSync(exportDir)).toBe(false)
  })

  it('leaves no file and no clipboard entry when the session is deleted meanwhile', async () => {
    const b = board()
    assignments.exportSourcesExist.mockReturnValueOnce(false)
    await expect(
      exportMarkdownFileToClipboard(
        { sessionId: 's9', fileName: 'a.md', markdown: 'x' },
        assignments,
        exportDir,
        b
      )
    ).rejects.toThrow()
    expect(existsSync(exportDir)).toBe(false)
    expect(b.clear).not.toHaveBeenCalled()
  })

  it('runs overlapping exports one after another; only the last file stays', async () => {
    const put = (fileName: string, sessionId: string): Promise<void> =>
      putMarkdownFileOnClipboard(
        {
          fileName,
          markdown: 'x'.repeat(200_000),
          sources: { sessionIds: [sessionId], dossierIds: [], noteIds: [] }
        },
        exportDir,
        board(),
        () => true
      )
    await Promise.all([put('a.md', 's1'), put('b.md', 's2'), put('c.md', 's3')])
    expect(exportedFiles()).toEqual(['c.md'])
    clearExportOfDeleted('sessionIds', ['s1', 's2'], exportDir)
    expect(exportedFiles()).toEqual(['c.md'])
  })

  it('never reuses a path: an old reference must not open the next file', async () => {
    const urls: string[] = []
    for (const sessionId of ['s1', 's2']) {
      const b = board()
      await exportMarkdownFileToClipboard(
        { sessionId, fileName: 'Gleich.md', markdown: sessionId },
        assignments,
        exportDir,
        b
      )
      urls.push(b.writeBuffer.mock.calls[0][1].toString('utf8'))
    }
    expect(existsSync(fileURLToPath(urls[0]))).toBe(false)
    expect(readFileSync(fileURLToPath(urls[1]), 'utf8')).toBe('s2')
  })

  it('leaves nothing behind when writing fails', async () => {
    const b = board()
    await expect(
      putMarkdownFileOnClipboard(
        // Länger als 255 Bytes: das Schreiben scheitert, der Ordner ist schon angelegt
        {
          fileName: `${'a'.repeat(300)}.md`,
          markdown: 'x',
          sources: { sessionIds: ['s1'], dossierIds: [], noteIds: [] }
        },
        exportDir,
        b,
        () => true
      )
    ).rejects.toThrow(/ENAMETOOLONG/)
    expect(existsSync(exportDir)).toBe(false)
    expect(b.clear).not.toHaveBeenCalled()
  })

  it('rejects a name longer than 255 UTF-8 bytes', async () => {
    const fileName = `${'ä'.repeat(127)}.md`
    await expect(
      exportMarkdownFileToClipboard(
        { sessionId: 's1', fileName, markdown: '' },
        assignments,
        exportDir,
        board()
      )
    ).rejects.toThrow()
  })

  it.each(['../x.md', 'a/b.md', '.versteckt.md', 'a:b.md', 'kein-markdown.txt', '.md'])(
    'rejects file name %j and touches nothing',
    async (fileName) => {
      const b = board()
      await expect(
        exportMarkdownFileToClipboard(
          { sessionId: 's1', fileName, markdown: 'x' },
          assignments,
          exportDir,
          b
        )
      ).rejects.toThrow()
      expect(b.clear).not.toHaveBeenCalled()
      expect(() => readdirSync(exportDir)).toThrow()
    }
  )
})
