import { open, type FileHandle } from 'fs/promises'

/**
 * Whether the cross-reference table of a PDF is where the file says it is.
 * Without it pdfjs scans the whole file on the main thread, which for a large
 * file blocks the app for seconds and takes about 1 GB of memory.
 */

const HEAD_BYTES = 1024
const TAIL_BYTES = 64 * 1024
const TARGET_BYTES = 64

async function readAt(file: FileHandle, position: number, length: number): Promise<string> {
  const buffer = Buffer.alloc(length)
  const { bytesRead } = await file.read(buffer, 0, length, position)
  return buffer.toString('latin1', 0, bytesRead)
}

export async function hasUsableXref(path: string): Promise<boolean> {
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    const tailStart = Math.max(0, size - TAIL_BYTES)
    const tail = await readAt(file, tailStart, size - tailStart)
    const last = tail.lastIndexOf('startxref')
    if (last < 0) return false
    const match = /^startxref\s+(\d+)/.exec(tail.slice(last, last + TARGET_BYTES))
    if (!match) return false
    const offset = Number(match[1])

    // With junk before the header the offsets usually count from the header.
    const header = (await readAt(file, 0, HEAD_BYTES)).indexOf('%PDF-')
    for (const position of new Set([offset, offset + Math.max(0, header)])) {
      if (position >= size) continue
      const target = await readAt(file, position, TARGET_BYTES)
      if (/^\s*(xref|\d+\s+\d+\s+obj)/.test(target)) return true
    }
    return false
  } finally {
    await file.close()
  }
}
