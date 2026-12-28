#!/usr/bin/env node
/**
 * Erzeugt die Rohdaten der erfundenen Demo-Sitzung (Epic #172) aus den Quellen in
 * diesem Ordner:
 *   - <out>/<id>.pcm   Gespräch aus sitzungen.json, 48 kHz mono s16le (macOS «say»,
 *                      Tonhöhe je Stimme verschoben, 1.2 s Stille zwischen den Beiträgen)
 *   - <out>/<id>.wav   dasselbe mit WAV-Header (zum Anhören, für die Aufnahme-Animation)
 *   - <out>/bericht.pdf         Text-PDF aus bericht.html (Chrome headless)
 *   - <out>/bericht-scan.pdf    dasselbe als Bild-PDF (leicht gedreht, verrauscht)
 *   - <out>/literatur/*.pdf|epub  erfundene Fachliteratur (literatur/literatur.json)
 *
 * Usage: node scripts/website/demo/build-demo-assets.mjs <out-dir> [--nur-literatur]
 * Braucht macOS (say, qlmanage), ffmpeg, Google Chrome, ImageMagick und zip.
 * --nur-literatur braucht nur Chrome (Pfad per CHROME=…) und zip.
 * Die Tonspur wird nicht veröffentlicht (Out of Scope #176).
 */
import { execFileSync } from 'child_process'
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join, resolve } from 'path'
import { fileURLToPath } from 'url'

const HERE = dirname(fileURLToPath(import.meta.url))
const OUT = process.argv[2]
const NUR_LITERATUR = process.argv.includes('--nur-literatur')
if (!OUT) {
  console.error('Usage: node scripts/website/demo/build-demo-assets.mjs <out-dir>')
  process.exit(1)
}
mkdirSync(OUT, { recursive: true })
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const RATE = 48000
const work = mkdtempSync(join(tmpdir(), 'therascript-demo-'))

function wavHeader(dataBytes) {
  const h = Buffer.alloc(44)
  h.write('RIFF', 0)
  h.writeUInt32LE(36 + dataBytes, 4)
  h.write('WAVE', 8)
  h.write('fmt ', 12)
  h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20)
  h.writeUInt16LE(1, 22)
  h.writeUInt32LE(RATE, 24)
  h.writeUInt32LE(RATE * 2, 28)
  h.writeUInt16LE(2, 32)
  h.writeUInt16LE(16, 34)
  h.write('data', 36)
  h.writeUInt32LE(dataBytes, 40)
  return h
}

function printPdf(html, pdf) {
  execFileSync(
    CHROME,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-pdf-header-footer',
      // Lesezeichen aus den Überschriften: die Fachliteratur bekommt ein Inhaltsverzeichnis
      '--generate-pdf-document-outline',
      // Nur für root (Linux): Chrome startet dort nicht in seiner Sandbox
      ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      `--print-to-pdf=${pdf}`,
      `file://${html}`
    ],
    { stdio: 'ignore' }
  )
}

const xml = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')

/** EPUB 3 mit Inhaltsverzeichnis; «mimetype» muss der erste Eintrag und unkomprimiert sein. */
function buildEpub(werk, quelle, file) {
  const { kapitel } = JSON.parse(readFileSync(quelle, 'utf8'))
  const dir = join(work, 'epub')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, 'META-INF'), { recursive: true })
  mkdirSync(join(dir, 'OEBPS'), { recursive: true })
  const put = (name, content) => writeFileSync(join(dir, name), content)
  const page = (title, body) => `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="de-CH">
<head><title>${xml(title)}</title></head>
<body>${body}</body>
</html>
`
  put('mimetype', 'application/epub+zip')
  put(
    'META-INF/container.xml',
    `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
`
  )
  const ids = kapitel.map((_, i) => `k${i + 1}`)
  kapitel.forEach((k, i) =>
    put(
      `OEBPS/${ids[i]}.xhtml`,
      page(k.titel, `<h1>${xml(k.titel)}</h1>${k.absaetze.map((a) => `<p>${xml(a)}</p>`).join('')}`)
    )
  )
  put(
    'OEBPS/nav.xhtml',
    page(
      'Inhalt',
      `<nav epub:type="toc"><ol>${kapitel
        .map((k, i) => `<li><a href="${ids[i]}.xhtml">${xml(k.titel)}</a></li>`)
        .join('')}</ol></nav>`
    )
  )
  put(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="id">urn:therascript:demo:${xml(werk.datei)}</dc:identifier>
<dc:title>${xml(werk.titel)}</dc:title>
<dc:creator>${xml(werk.autor)}</dc:creator>
<dc:language>de-CH</dc:language>
<meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
${ids.map((id) => `<item id="${id}" href="${id}.xhtml" media-type="application/xhtml+xml"/>`).join('\n')}
</manifest>
<spine>${ids.map((id) => `<itemref idref="${id}"/>`).join('')}</spine>
</package>
`
  )
  rmSync(file, { force: true })
  execFileSync('zip', ['-q', '-X', '-0', file, 'mimetype'], { cwd: dir })
  execFileSync('zip', ['-q', '-X', '-r', '-9', '-D', file, 'META-INF', 'OEBPS'], { cwd: dir })
}

function buildLiteratur() {
  const source = join(HERE, 'literatur')
  const { werke } = JSON.parse(readFileSync(join(source, 'literatur.json'), 'utf8'))
  const target = resolve(OUT, 'literatur')
  mkdirSync(target, { recursive: true })
  for (const w of werke) {
    const file = join(target, w.datei)
    if (w.datei.endsWith('.epub')) buildEpub(w, join(source, w.quelle), file)
    else printPdf(join(source, w.quelle), file)
    console.log(`literatur/${w.datei}`)
  }
}

try {
  buildLiteratur()
  if (NUR_LITERATUR) {
    rmSync(work, { recursive: true, force: true })
    process.exit(0)
  }
  const { sitzungen, aufnahmeAnimation } = JSON.parse(
    readFileSync(join(HERE, 'sitzungen.json'), 'utf8')
  )
  const silence = Buffer.alloc(Math.round(1.2 * RATE) * 2)
  for (const s of [...sitzungen, aufnahmeAnimation]) {
    const parts = []
    s.turns.forEach(([voice, text], i) => {
      const aiff = join(work, `${s.id}-${i}.aiff`)
      const wav = join(work, `${s.id}-${i}.wav`)
      const [name, pitch = '1'] = voice.split('@')
      execFileSync('say', ['-v', name, '-r', '172', '-o', aiff, text])
      // Tonhöhe um den Faktor verschieben, Tempo beibehalten; say liefert 22.05 kHz.
      const f = Number(pitch)
      execFileSync('ffmpeg', [
        '-loglevel',
        'error',
        '-y',
        '-i',
        aiff,
        '-af',
        `asetrate=22050*${f},aresample=${RATE},atempo=${1 / f}`,
        '-ac',
        '1',
        '-ar',
        String(RATE),
        '-c:a',
        'pcm_s16le',
        wav
      ])
      const data = readFileSync(wav)
      if (i > 0) parts.push(silence)
      parts.push(data.subarray(data.indexOf(Buffer.from('data')) + 8))
    })
    // Das Fake-Mikrofon spielt in Schleife: Stille am Ende, damit der Anfang nicht
    // noch einmal zu hören ist, bis capture.mjs die Aufnahme stoppt.
    if (s === aufnahmeAnimation) parts.push(silence, silence, silence, silence)
    const pcm = Buffer.concat(parts)
    writeFileSync(join(OUT, `${s.id}.pcm`), pcm)
    writeFileSync(join(OUT, `${s.id}.wav`), Buffer.concat([wavHeader(pcm.length), pcm]))
    console.log(`${s.id}: ${(pcm.length / (RATE * 2)).toFixed(1)} s`)
  }

  const pdf = join(OUT, 'bericht.pdf')
  printPdf(join(HERE, 'bericht.html'), pdf)
  console.log(`bericht.pdf`)

  // «Scan»: erste Seite rastern, leicht drehen, Graustufen, Rauschen → Bild-PDF
  // ohne Textschicht (TheraScript erkennt es als gescannt und nutzt die OCR).
  execFileSync('qlmanage', ['-t', '-s', '1700', '-o', work, pdf], { stdio: 'ignore' })
  const thumb = join(
    work,
    readdirSync(work).find((f) => f.startsWith('bericht.pdf'))
  )
  const scanned = join(work, 'scan.png')
  execFileSync('magick', [
    thumb,
    '-background',
    'white',
    '-alpha',
    'remove',
    '-colorspace',
    'Gray',
    '-rotate',
    '0.7',
    '-attenuate',
    '0.35',
    '+noise',
    'Gaussian',
    '-blur',
    '0x0.4',
    '-level',
    '8%,92%',
    scanned
  ])
  // In einem Schritt mit dem PDF-Export kam eine leere Seite heraus.
  const scan = join(OUT, 'bericht-scan.pdf')
  execFileSync('magick', [
    scanned,
    '-density',
    '150',
    '-units',
    'PixelsPerInch',
    '-compress',
    'jpeg',
    '-quality',
    '80',
    scan
  ])
  console.log(`bericht-scan.pdf`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
