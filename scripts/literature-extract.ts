import { readFileSync, writeFileSync } from 'fs'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { openPdfDocument, releasePdfDocument } from '../src/main/utils/pdfjs-loader'
import { joinTextItems } from '../src/main/utils/pdf-text-join'

/**
 * Liest den Text der Fachartikel des Literatur-Referenz-Sets mit dem PDF-Weg
 * der App (pdfjs + `joinTextItems`), eine Zeile «B: …» pro Seite — das Format
 * von `tests/fixtures/search-literature/reports/`.
 *
 * Aufruf: npx tsx scripts/literature-extract.ts <datei.pdf> <ziel.txt> "<Kopfzeile>"
 */
async function main(): Promise<void> {
  const [pdf, out, header] = process.argv.slice(2)
  if (!pdf || !out || !header) throw new Error('Aufruf: <datei.pdf> <ziel.txt> "<Kopfzeile>"')
  const doc: PDFDocumentProxy = await openPdfDocument(new Uint8Array(readFileSync(pdf)))
  const lines = [`# ${header}`]
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    const text = joinTextItems((await page.getTextContent()).items)
    // Wie PDFExtractionExecutor: Seiten bis 50 Zeichen gelten als eingescannt
    if (text.length > 50) lines.push(`B: ${text}`)
  }
  releasePdfDocument(doc)
  writeFileSync(out, lines.join('\n') + '\n')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
