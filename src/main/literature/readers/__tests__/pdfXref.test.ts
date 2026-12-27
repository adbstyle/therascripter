// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { makePdf } from '../../__tests__/pdfFixtures'
import { hasUsableXref } from '../pdfXref'

const PDF = makePdf([[{ text: 'Ein Satz.', y: 500 }]]).toString('latin1')

let dir: string
let count = 0

async function check(content: string): Promise<boolean> {
  const path = join(dir, `${++count}.pdf`)
  writeFileSync(path, content, 'latin1')
  return hasUsableXref(path)
}

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'pdf-xref-test-'))
})

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('hasUsableXref', () => {
  it('accepts a table, a stream object, junk before the header and whitespace', async () => {
    expect(await check(PDF)).toBe(true)
    expect(await check(`junk\n${PDF}`)).toBe(true)
    expect(await check('%PDF-1.7\n\n\n12 0 obj\nendobj\nstartxref\n9\n%%EOF\n')).toBe(true)
  })

  it('refuses a missing or wrong startxref', async () => {
    expect(await check(PDF.replace('startxref', 'startref'))).toBe(false)
    expect(await check(PDF.replace(/startxref\n\d+/, 'startxref\n12'))).toBe(false)
    expect(await check(PDF.replace(/startxref\n\d+/, 'startxref\n999999'))).toBe(false)
    expect(await check('')).toBe(false)
  })
})
