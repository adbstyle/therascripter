#!/usr/bin/env node
/**
 * Nimmt Standbilder und Animationen der Landing Page (Epic #172) aus einer laufenden
 * TheraScript-Demo-Instanz auf — über CDP, mit echten Maus-Events auf der
 * echten Oberfläche. Ablauf und Voraussetzungen: docs/product/operations/website.md.
 *
 * Usage:
 *   CDP_PORT=9224 node scripts/website/capture.mjs stills <out-dir>   (Einträge, Dossiers, Dossier, Editor,
 *                                Sprecher, Notiz, Fachliteratur, KI-Verbindungen, Suche)
 *   CDP_PORT=9224 node scripts/website/capture.mjs editor <out-dir>     (Animation: Begriff → Sperrliste)
 *   CDP_PORT=9224 node scripts/website/capture.mjs pdf <out-dir> <pdf>  (Animation: PDF-Import)
 *   CDP_PORT=9224 node scripts/website/capture.mjs aufnahme <out-dir>   (Animation: Aufnahme → Transkript)
 *
 * Jede Aufnahme entsteht in hellem und dunklem Erscheinungsbild (<name>-light/-dark).
 * Animationen landen als Einzelbilder plus Zeitachse in <out-dir>/<name>-<theme>/,
 * build-gifs.sh macht daraus die GIFs und die Endzustands-Standbilder.
 *
 * Der Screencast zeigt nur den Fensterinhalt: Ampel-Knöpfe und Mauszeiger blendet
 * das Skript als Overlay ein (die Ampel liegt bei hiddenInset an trafficLightPosition
 * 16/16, siehe createWindow in src/main/index.ts).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import { basename, dirname, join, resolve } from 'path'
import { fileURLToPath } from 'url'
import { send as rawSend, evalInApp, onEvent, closeCdp } from '../e2e/cdp.mjs'
import { assertDemoInstance } from './demo/guard.mjs'

/** CDP-Aufruf mit Timeout: ein hängender Befehl soll den Lauf abbrechen, nicht blockieren. */
async function send(method, params) {
  let timer
  const r = await Promise.race([
    rawSend(method, params),
    new Promise(
      (_, rej) => (timer = setTimeout(() => rej(new Error(`CDP-Timeout: ${method}`)), 15_000))
    )
  ])
  clearTimeout(timer)
  if (r.error) throw new Error(`${method}: ${r.error.message}`)
  return r
}

const [MODE, OUT, ARG] = process.argv.slice(2)
if (!MODE || !OUT) {
  console.error(
    'Usage: node scripts/website/capture.mjs <stills|editor|pdf|aufnahme> <out-dir> [pdf]'
  )
  process.exit(1)
}
mkdirSync(OUT, { recursive: true })
// Nur einzelne Standbilder schreiben, z. B. ONLY="notiz ki"
const ONLY = (process.env.ONLY ?? '').split(' ').filter(Boolean)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// 1100 × 726 (Seitenverhältnis wie die ausgelieferten 1600 × 1056): Mit der 256 px breiten
// Seitenleiste bleiben 844 px Inhalt — genug für die zwei Spalten der Dossier-Seite.
const WIDTH = 1100
const HEIGHT = 726
const SIDEBAR = 'nav[aria-label="Seitenleiste"]'
// Ampel-Knöpfe: Lage wie trafficLightPosition in src/main (bei Änderung dort nachführen),
// Grösse wie unter macOS 26 (build-scripts/windowStyle.js): 14 px im Abstand von 23 px
const TRAFFIC_LIGHTS = { x: 16, y: 15 }

// ── Fenster, Overlay, Theme ──────────────────────────────────────────────────

async function setWindow() {
  // Browser.setWindowBounds gibt es auf dem Page-Target nicht; die Emulation legt
  // die Fenstergrösse für Screenshot und Screencast fest (Retina: Faktor 2).
  await send('Emulation.setDeviceMetricsOverride', {
    width: WIDTH,
    height: HEIGHT,
    deviceScaleFactor: 2,
    mobile: false
  })
  // Ein verdecktes Fenster liefert Eingaben nur verzögert (mouseMoved bis 5 s).
  await send('Page.bringToFront', {})
  // Rollbalken wie bei Bedienung mit dem Trackpad: unsichtbar, solange niemand rollt
  await send('Emulation.setScrollbarsHidden', { hidden: true })
  await sleep(400)
}

const OVERLAY = `(() => {
  if (document.getElementById('__cap')) return true
  const root = document.createElement('div')
  root.id = '__cap'
  root.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647'
  ;['#ff5f57', '#febc2e', '#28c840'].forEach((c, i) => {
    const d = document.createElement('div')
    d.style.cssText = 'position:absolute;top:${TRAFFIC_LIGHTS.y}px;left:' + (${TRAFFIC_LIGHTS.x} + i * 23) + 'px;width:14px;height:14px;border-radius:50%;background:' + c + ';box-shadow:inset 0 0 0 0.5px rgba(0,0,0,.18)'
    root.appendChild(d)
  })
  const cur = document.createElement('div')
  cur.id = '__cur'
  cur.style.cssText = 'position:absolute;left:-40px;top:-40px;width:22px;height:22px;display:none'
  cur.innerHTML = '<svg viewBox="0 0 22 22" width="22" height="22"><path d="M3 2 L3 18 L7.2 14 L10 20.5 L12.6 19.4 L9.9 13.2 L15.8 13.2 Z" fill="#000" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>'
  root.appendChild(cur)
  document.body.appendChild(root)
  return true
})()`

async function overlay() {
  await evalInApp(OVERLAY)
}

/** Wartet, bis der Ausdruck in der App wahr ist. */
async function waitFor(expression, what, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await evalInApp(expression).catch(() => false)) return
    await sleep(200)
  }
  throw new Error(`${what} erscheint nicht`)
}

/** Lädt das Fenster neu; `panel` = gemerkte Wahl der rechten Seitenleiste («Übersicht»). */
async function setTheme(theme, { panel = true } = {}) {
  await evalInApp(`window.api.settings.set('theme', '${theme}')`)
  await evalInApp(`window.api.settings.set('sidePanelOpen', ${panel})`)
  await send('Page.reload', {})
  await sleep(1000)
  await waitFor(`!!document.querySelector('${SIDEBAR} button')`, 'Seitenleiste')
  await sleep(1000)
  await dismissNews()
  await overlay()
}

/** Die Neuerungen (#151) gehören nicht ins Bild (der Startzustand hat sie schon gesehen). */
async function dismissNews() {
  await evalInApp(`(() => {
    const news = document.querySelector('[role="dialog"][aria-label^="Neu in Version"]')
    ;[...(news?.querySelectorAll('button') ?? [])].find((b) => b.innerText === 'Schliessen')?.click()
    return true
  })()`)
  await sleep(300)
}

// ── DOM-Helfer und Maus ──────────────────────────────────────────────────────

/** Mittelpunkt des sichtbaren Elements mit genau diesem Text (oder aria-label/title). */
async function centerOf(
  text,
  { selector = 'button, [role="button"], [role="menuitem"], a, div, span', nth = 0 } = {}
) {
  const r = await evalInApp(`(() => {
    const t = ${JSON.stringify(text)}
    const hits = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => {
      const own = (el.innerText || '').trim()
      const lab = el.getAttribute('aria-label') || el.getAttribute('title') || ''
      if (!(own === t || lab === t)) return false
      const b = el.getBoundingClientRect()
      return b.width > 0 && b.height > 0
    })
    const el = hits[${nth}]
    if (!el) return null
    el.scrollIntoView({ block: 'center' })
    const b = el.getBoundingClientRect()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  })()`)
  if (!r) throw new Error(`Element «${text}» nicht gefunden`)
  return r
}

let mouse = { x: WIDTH / 2, y: HEIGHT / 2 }
/** Blendet den Zeiger an der aktuellen Mausposition ein — nicht dort, wo er zuletzt stand. */
async function showCursor(on) {
  await evalInApp(`(() => {
    const c = document.getElementById('__cur')
    c.style.left = '${mouse.x - 3}px'
    c.style.top = '${mouse.y - 2}px'
    c.style.display = '${on ? 'block' : 'none'}'
    return true
  })()`)
}
async function moveTo(x, y, { steps = 14, button = 'none' } = {}) {
  const from = { ...mouse }
  for (let i = 1; i <= steps; i++) {
    const k = i / steps
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2
    const p = { x: from.x + (x - from.x) * e, y: from.y + (y - from.y) * e }
    await evalInApp(
      `(() => { const c = document.getElementById('__cur'); c.style.left = '${p.x - 3}px'; c.style.top = '${p.y - 2}px'; return true })()`
    )
    const t = Date.now()
    await send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: p.x,
      y: p.y,
      button,
      buttons: button === 'left' ? 1 : 0
    })
    if (process.env.DEBUG && Date.now() - t > 500)
      console.log(`      langsam: mouseMoved ${Date.now() - t} ms`)
    await sleep(16)
  }
  mouse = { x, y }
}
async function click(x, y) {
  if (process.env.DEBUG) console.log(`      → ${Math.round(x)}/${Math.round(y)}`)
  await moveTo(x, y)
  await sleep(120)
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x,
    y,
    button: 'left',
    buttons: 1,
    clickCount: 1
  })
  await sleep(70)
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x,
    y,
    button: 'left',
    buttons: 0,
    clickCount: 1
  })
}
async function clickText(text, opts) {
  if (process.env.DEBUG)
    console.log(`    ${new Date().toISOString().slice(14, 19)} klick «${text}»`)
  const p = await centerOf(text, opts)
  await click(p.x, p.y)
}
async function drag(a, b) {
  await moveTo(a.x, a.y)
  await sleep(150)
  await send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: a.x,
    y: a.y,
    button: 'left',
    buttons: 1,
    clickCount: 1
  })
  await moveTo(b.x, b.y, { steps: 24, button: 'left' })
  await send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: b.x,
    y: b.y,
    button: 'left',
    buttons: 0,
    clickCount: 1
  })
}

/** Viewport-Rechteck eines Worts im Editor-Text (erstes Vorkommen). */
async function wordRect(word) {
  return evalInApp(`(() => {
    const root = document.querySelector('.ProseMirror')
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let n
    while ((n = walker.nextNode())) {
      const i = n.data.indexOf(${JSON.stringify(word)})
      if (i < 0) continue
      const r = document.createRange()
      r.setStart(n, i); r.setEnd(n, i + ${word.length})
      r.startContainer.parentElement.scrollIntoView({ block: 'center' })
      const b = r.getBoundingClientRect()
      return { left: b.left, right: b.right, y: b.top + b.height / 2 }
    }
    return null
  })()`)
}

// ── Navigation ───────────────────────────────────────────────────────────────

async function sessions() {
  return evalInApp('window.api.sessions.list()')
}
/** Klick auf eine Zeile der Seitenleiste (Epic #192; sie ersetzt die frühere untere Leiste). */
async function sidebarGo(label) {
  await clickText(label, { selector: `${SIDEBAR} button` })
  await sleep(800)
}
async function toList() {
  await sidebarGo('Einträge')
}
async function toDossiers() {
  await sidebarGo('Alle Patientendossiers')
}
async function toLiterature() {
  await sidebarGo('Fachliteratur')
}
async function openDossier(nameInList) {
  await clickText(nameInList, { selector: 'main [data-anchor-id] [data-row-open]' })
  await sleep(1200)
}
/** Zeile oder Karte über ihre Titelzeile anklicken, dort liegt der Knopf «… öffnen». */
async function openCard(attribute, id) {
  const p = await evalInApp(`(() => {
    const el = document.querySelector('main [${attribute}="${id}"] p')
    if (!el) return null
    el.scrollIntoView({ block: 'center' })
    const b = el.getBoundingClientRect()
    return { x: b.x + Math.min(b.width / 2, 120), y: b.y + b.height / 2 }
  })()`)
  if (!p) throw new Error(`Karte ${id} nicht gefunden`)
  await click(p.x, p.y)
  await sleep(1200)
}
const openSession = (id) => openCard('data-session-id', id)
async function sidePanel(open) {
  // aria-pressed am Umschalter ist der verlässliche Zustand; die Übersicht bleibt
  // auch geschlossen im DOM.
  const isOpen = await evalInApp(
    `document.querySelector('[aria-label="Übersicht ein-/ausblenden"]')?.getAttribute('aria-pressed') === 'true'`
  )
  if (isOpen !== open) {
    await clickText('Übersicht ein-/ausblenden', { selector: 'button' })
    await sleep(500)
  }
}

/** Wartet, bis die Sitzung fertig verarbeitet ist (inkl. Zusammenfassung); Frist 15 min. */
async function waitForSession(find, what) {
  const deadline = Date.now() + 900_000
  while (Date.now() < deadline) {
    const s = find(await sessions())
    if (s?.status === 'error') throw new Error(`${what}: ${s.errorMessage}`)
    if (s?.status === 'review' && !(await evalInApp('window.api.tasks.isProcessing()'))) return s
    await sleep(1000)
  }
  throw new Error(`${what}: nicht innerhalb von 15 min fertig`)
}

// ── Aufnahme ─────────────────────────────────────────────────────────────────

/**
 * Zeiger weg und Fokus lösen, sonst steht ein Tooltip oder ein Fokusring im Bild.
 * Unten rechts in der Ecke liegt auf keiner Seite etwas Anklickbares.
 */
async function park() {
  mouse = { x: WIDTH - 2, y: HEIGHT - 2 }
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...mouse })
  await evalInApp('(document.activeElement?.blur?.(), true)')
}

/** `keepFocus`: im Suchfenster bleibt der Fokus im Feld. */
async function still(name, { keepFocus = false } = {}) {
  if (ONLY.length > 0 && !ONLY.some((n) => name.startsWith(`${n}-`))) return
  await showCursor(false)
  if (!keepFocus) await park()
  // Meldungen («Gespeichert», «kopiert») verschwinden von selbst
  await waitFor(`!document.querySelector('[aria-label="Meldung schliessen"]')`, 'Bild ohne Meldung')
  await sleep(600)
  const t = Date.now()
  const r = await send('Page.captureScreenshot', { format: 'png' })
  if (process.env.DEBUG) console.log(`      Screenshot ${Date.now() - t} ms`)
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, 'base64'))
  console.log(`  ${name}.png`)
}

/** Screencast mitschneiden; Einzelbilder + timeline.json (Sekunden pro Bild). */
function startScreencast(name) {
  const dir = join(OUT, name)
  mkdirSync(dir, { recursive: true })
  const frames = []
  const off = onEvent(async (msg) => {
    if (msg.method !== 'Page.screencastFrame') return
    const { data, metadata, sessionId } = msg.params
    frames.push({ data, t: metadata.timestamp })
    send('Page.screencastFrameAck', { sessionId })
  })
  // JPEG statt PNG: ~1400 Bilder pro Aufnahme-Animation, das GIF wird ohnehin auf 880 px
  // verkleinert. Die doppelte Auflösung bleibt für das Endzustands-Standbild.
  send('Page.startScreencast', {
    format: 'jpeg',
    quality: 92,
    maxWidth: WIDTH * 2,
    maxHeight: HEIGHT * 2,
    everyNthFrame: 1
  })
  return {
    /**
     * Wartezeiten ohne Bewegung (z. B. Verarbeitung) auf `maxGap` Sekunden kürzen;
     * `fast` = [von, bis] (Epoch-Sekunden) läuft mit `fastFactor` beschleunigt.
     */
    async stop({ maxGap = 1.6, holdEnd = 2.5, fast = null, fastFactor = 0.4 } = {}) {
      await sleep(400)
      await send('Page.stopScreencast', {})
      off()
      const timeline = frames.map((f, i) => {
        const next = frames[i + 1]
        let d = next ? Math.min(next.t - f.t, maxGap) : holdEnd
        if (next && fast && f.t >= fast[0] && f.t <= fast[1]) d *= fastFactor
        const file = `f${String(i).padStart(4, '0')}.jpg`
        writeFileSync(join(dir, file), Buffer.from(f.data, 'base64'))
        return { file, duration: Number(d.toFixed(3)) }
      })
      writeFileSync(join(dir, 'timeline.json'), JSON.stringify(timeline, null, 1))
      console.log(`  ${name}/ ${frames.length} Bilder`)
    }
  }
}

// ── Szenarien ────────────────────────────────────────────────────────────────

/** Suchfenster (⌘K, #209) öffnen — mit Mausklick auf den Knopf der Seitenleiste. */
async function openSearch() {
  const p = await evalInApp(`(() => {
    const b = document.querySelector('${SIDEBAR} button[aria-keyshortcuts="Meta+K"]').getBoundingClientRect()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  })()`)
  await click(p.x, p.y)
  await sleep(700)
}
async function typeInFocus(text) {
  for (const ch of text) {
    await send('Input.insertText', { text: ch })
    await sleep(70)
  }
}
async function pressKey(key, code = key) {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code })
}
/** Wartet, bis das Suchfenster Treffer zeigt und die Bedeutungssuche geantwortet hat. */
async function waitForSearchResults() {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    const state = await evalInApp(`(() => {
      const d = document.querySelector('[role="dialog"][aria-label^="Patientendossiers"]')
      if (!d) return { open: false }
      return { open: true, status: d.querySelector('[role="status"]')?.textContent?.trim() ?? '' }
    })()`)
    // Fertig, wenn die Live-Region eine Trefferzahl nennt und die Suche nach Bedeutung
    // nicht mehr aussteht («Treffer nach Bedeutung werden gesucht»).
    if (state.open && state.status && !/werden gesucht/.test(state.status)) return state.status
    await sleep(500)
  }
  throw new Error('Suchtreffer erscheinen nicht')
}

const DEMO = join(dirname(fileURLToPath(import.meta.url)), 'demo')
const readDemo = (file) => JSON.parse(readFileSync(join(DEMO, file), 'utf8'))
// Namen und Nachnamen kommen aus dossiers.json, damit Umbenennungen dort genügen.
const DEMO_DOSSIERS = readDemo('dossiers.json').dossiers
function demoDossier(id) {
  const d = DEMO_DOSSIERS.find((x) => x.id === id)
  if (!d) throw new Error(`Demo-Dossier «${id}» fehlt in dossiers.json`)
  return d
}
const dossierName = (id) => `${demoDossier(id).lastName}, ${demoDossier(id).firstName}`

/** Die Aufnahme eines Demo-Dossiers, gefunden über ihren Verlauf statt über Titel. */
async function demoSession(id) {
  const { lastName } = demoDossier(id)
  const dossier = (await evalInApp('window.api.dossiers.list()')).find(
    (d) => d.lastName === lastName
  )
  const timeline = dossier
    ? await evalInApp(`window.api.dossiers.timeline(${JSON.stringify(dossier.id)})`)
    : []
  const session = timeline.find((e) => e.type === 'audio')
  if (!session) throw new Error(`Aufnahme zu «${lastName}» fehlt — Demo neu laden`)
  return session
}

const SEARCHES = [
  ['suche', demoDossier('brunner').lastName],
  ['bedeutung', 'Prüfungsangst']
]

/** Einstellungen → KI-Verbindungen mit aufgeklappten Rechten der Demo-Verbindung. */
async function openAiRights(name) {
  await clickText('Einstellungen', { selector: `${SIDEBAR} button, aside button, button` })
  await sleep(800)
  await clickText('KI-Verbindungen', { selector: '[data-settings-nav] button' })
  await sleep(800)
  await clickText(`Rechte ändern: ${name}`, { selector: 'button' })
  await waitFor(
    `!!document.querySelector('table[aria-label="Rechte von «${name}»"] tbody tr, [role="group"] table tbody tr')`,
    'Rechte-Tabelle'
  )
  // Die Tabelle steht unter langen Hinweisen: vom Satz direkt über der Tabelle an ins Bild
  // rollen, damit Rechte und Fussnote ganz sichtbar sind
  await evalInApp(`(() => {
    const table = document.querySelector('[role="dialog"] table')
    const above = table.closest('[role="group"]')?.querySelector(':scope > p') ?? table
    // Nur den Rollbereich verschieben: scrollIntoView verschöbe auch das Fenster selbst
    let el = table.parentElement
    while (el && !/auto|scroll/.test(getComputedStyle(el).overflowY)) el = el.parentElement
    if (el) el.scrollTop += above.getBoundingClientRect().top - el.getBoundingClientRect().top - 4
    return true
  })()`)
}

async function stills() {
  const haupt = await demoSession('brunner')
  const multi = await demoSession('meier')
  const steiner = await demoSession('steiner')
  const bildNotiz = readDemo('notizen.json').notizen.find((n) => n.bild)
  const notiz = (await evalInApp('window.api.notes.list()')).find(
    (n) => n.heading === bildNotiz.titel
  )
  if (!notiz) throw new Error(`Notiz «${bildNotiz.titel}» fehlt — Demo neu laden`)
  const works = await evalInApp('window.api.literature.list()')
  if (works.length === 0) throw new Error('Keine Fachliteratur — Demo neu laden')
  const { kiVerbindung } = readDemo('dossiers.json')

  for (const theme of ['light', 'dark']) {
    await setTheme(theme)
    // «Zuletzt geöffnet» füllt sich nur durch echtes Öffnen (#213): vorweg durch ein Werk,
    // eine Notiz, Dossiers und Sitzungen, in beiden Erscheinungsbildern gleich.
    await toList()
    await openSession(steiner.id)
    await toLiterature()
    await openCard('data-anchor-id', works.at(-1).id)
    await toDossiers()
    await openDossier(dossierName('meier'))
    await toList()
    await openCard('data-anchor-id', notiz.id)
    await toList()
    await openSession(multi.id)
    await toDossiers()
    await openDossier(dossierName('steiner'))

    await toList()
    await still(`sitzungen-${theme}`)
    await toDossiers()
    await still(`dossiers-${theme}`)
    await openDossier(dossierName('brunner'))
    await sidePanel(true)
    await still(`dossier-${theme}`)
    await toList()
    await openSession(haupt.id)
    await sidePanel(true)
    await still(`editor-${theme}`)
    await toList()
    await openSession(multi.id)
    await sidePanel(false)
    await still(`sprecher-${theme}`)
    await sidePanel(true)
    await toList()
    await openCard('data-anchor-id', notiz.id)
    await still(`notiz-${theme}`)
    await toLiterature()
    await still(`literatur-${theme}`)
    await openAiRights(kiVerbindung.name)
    await still(`ki-${theme}`)
    await pressKey('Escape')
    await waitFor(`!document.querySelector('[role="dialog"][aria-modal="true"]')`, 'Fensterschluss')
    await toList()
    // Zwei Bilder: Name → Dossier plus Fundstellen im Klartext; Begriff → Treffer nach Bedeutung
    // (die Demo-Sitzung spricht von «Prüfungsdruck», nicht von «Prüfungsangst»).
    for (const [name, query] of SEARCHES) {
      await openSearch()
      await typeInFocus(query)
      await waitForSearchResults()
      await sleep(800)
      await still(`${name}-${theme}`, { keepFocus: true })
      await pressKey('Escape')
      await sleep(500)
    }
  }
}

async function editorAnimation() {
  const haupt = await demoSession('brunner')
  // Ausgangszustand sichern: Die Animation ersetzt «Panikstörung» dauerhaft.
  const snapshot = await evalInApp(`window.api.review.load(${JSON.stringify(haupt.id)})`)
  for (const theme of ['light', 'dark']) {
    try {
      await setTheme(theme)
      await toList()
      await openSession(haupt.id)
      // Ohne Seitenleiste bleibt der Text im GIF gross genug zum Lesen.
      await sidePanel(false)
      const w = await wordRect('Panikstörung')
      if (!w) {
        throw new Error(
          '«Panikstörung» steht nicht (mehr) als Klartext im Transkript — Demo neu laden'
        )
      }
      mouse = { x: w.left - 60, y: w.y + 70 }
      await showCursor(true)
      const rec = startScreencast(`editor-${theme}`)
      await sleep(1500)
      await drag({ x: w.left + 1, y: w.y }, { x: w.right - 1, y: w.y })
      await sleep(900)
      await clickText('Auf Sperrliste setzen', { selector: '[role="menuitem"]' })
      await sleep(700)
      await clickText('Medizinisch', { selector: '[role="menuitem"]' })
      await sleep(1100)
      await clickText('Hinzufügen', { selector: 'button' })
      await sleep(1800)
      await moveTo(mouse.x + 40, mouse.y + 140)
      await rec.stop({ holdEnd: 3 })
    } finally {
      // Ausgangszustand wiederherstellen — auch wenn der Lauf abbricht.
      await showCursor(false)
      await toList()
      const entry = (await evalInApp('window.api.blocklist.list()')).find(
        (e) => e.term === 'Panikstörung'
      )
      if (entry) await evalInApp(`window.api.blocklist.delete(${JSON.stringify(entry.id)})`)
      await evalInApp(
        `window.api.review.save(${JSON.stringify(haupt.id)}, ${JSON.stringify(snapshot.document)}, ${JSON.stringify(snapshot.entityMap)})`
      )
    }
  }
}

/** Datei wie aus dem Finder auf die Liste ziehen: derselbe Weg wie beim Ablegen von Hand. */
async function dropFile(path, to) {
  const data = { items: [], files: [path], dragOperationsMask: 1 }
  const ghost = `(() => {
    const g = document.createElement('div')
    g.id = '__file'
    g.textContent = ${JSON.stringify(basename(path))}
    g.style.cssText = 'position:absolute;padding:4px 10px;border-radius:6px;background:rgba(40,40,40,.85);color:#fff;font:12px -apple-system,sans-serif;white-space:nowrap'
    document.getElementById('__cap').prepend(g)
    return true
  })()`
  await evalInApp(ghost)
  const from = { ...mouse }
  for (let i = 0; i <= 30; i++) {
    const k = i / 30
    const x = from.x + (to.x - from.x) * k
    const y = from.y + (to.y - from.y) * k
    await evalInApp(`(() => {
      for (const [id, dx, dy] of [['__cur', -3, -2], ['__file', 10, 18]]) {
        const s = document.getElementById(id).style
        s.left = ${x} + dx + 'px'
        s.top = ${y} + dy + 'px'
      }
      return true
    })()`)
    await send('Input.dispatchDragEvent', {
      type: i === 0 ? 'dragEnter' : 'dragOver',
      x,
      y,
      data
    })
    await sleep(30)
  }
  mouse = to
  await sleep(600)
  await send('Input.dispatchDragEvent', { type: 'drop', ...to, data })
  await evalInApp(`(document.getElementById('__file').remove(), true)`)
}

async function pdfAnimation(pdfPath) {
  if (!pdfPath) throw new Error('PDF fehlt: capture.mjs pdf <out-dir> <pdf>')
  for (const theme of ['light', 'dark']) {
    await setTheme(theme, { panel: false })
    await toList()
    mouse = { x: WIDTH - 90, y: HEIGHT - 80 }
    await showCursor(true)
    const before = new Set((await sessions()).map((s) => s.id))
    const rec = startScreencast(`pdf-${theme}`)
    try {
      await sleep(1200)
      // Nach dem Ablegen bleibt «Einträge» offen und hebt die neue Zeile hervor; sie durchläuft
      // sichtbar Text auslesen, Schrift erkennen, Pseudonymisieren.
      const target = await evalInApp(`(() => {
      const b = document.querySelector('main').getBoundingClientRect()
      return { x: b.x + b.width / 2, y: b.y + b.height * 0.45 }
    })()`)
      await dropFile(resolve(pdfPath), target)
      await moveTo(WIDTH - 90, HEIGHT - 80)
      const done = await waitForSession((l) => l.find((x) => !before.has(x.id)), 'PDF-Import')
      await sleep(1200)
      await openSession(done.id)
      await sleep(1500)
      await rec.stop({ maxGap: 0.8, holdEnd: 3 })
    } finally {
      await deleteNewSessions(before)
    }
  }
}

async function recordingAnimation() {
  // Erwartet eine Instanz, die mit Chromiums Fake-Mikrofon gestartet wurde
  // (scripts/website/demo/start-demo-instance.sh … --fake-mic <wav>).
  for (const theme of ['light', 'dark']) {
    await setTheme(theme, { panel: false })
    await toList()
    mouse = { x: WIDTH - 380, y: 260 }
    await showCursor(true)
    const before = new Set((await sessions()).map((s) => s.id))
    const rec = startScreencast(`aufnahme-${theme}`)
    try {
      await sleep(1200)
      await clickText('Neu erfassen', { selector: 'main button' })
      await sleep(600)
      await clickText('Aufnahme starten', { selector: 'main [role="menuitem"]' })
      const fastFrom = Date.now() / 1000 + 1.5
      // Unter dem Zeiger liegt sonst der nachgerückte Knopf und zeigt seinen Tooltip
      await moveTo(mouse.x - 200, mouse.y + 250)
      // Länge von aufnahme-animation.wav (Kurzdialog aus sitzungen.json) plus Reserve
      await sleep(10_500)
      const fastTo = Date.now() / 1000 - 0.5
      await clickText('Aufnahme stoppen', { selector: 'main button' })
      await moveTo(mouse.x - 200, mouse.y + 250)
      const s = await waitForSession((l) => l.find((x) => !before.has(x.id)), 'Aufnahme')
      await sleep(1200)
      await openSession(s.id)
      await sleep(1500)
      await rec.stop({ maxGap: 0.8, holdEnd: 3, fast: [fastFrom, fastTo] })
    } finally {
      await deleteNewSessions(before)
    }
  }
}

/** Räumt die Sitzungen einer Animation ab, auch nach einem Abbruch (sonst stehen sie im Bild). */
async function deleteNewSessions(before) {
  await showCursor(false)
  await toList()
  for (const s of await sessions()) {
    if (before.has(s.id)) continue
    const id = JSON.stringify(s.id)
    if (s.status === 'recording') await evalInApp(`window.api.recording.stop(${id})`)
    await evalInApp(`window.api.sessions.delete(${id})`)
  }
}

try {
  await assertDemoInstance(evalInApp)
  await setWindow()
  if (MODE === 'stills') await stills()
  else if (MODE === 'editor') await editorAnimation()
  else if (MODE === 'pdf') await pdfAnimation(ARG)
  else if (MODE === 'aufnahme') await recordingAnimation()
  else throw new Error(`Unbekannter Modus ${MODE}`)
  await setTheme('light')
} finally {
  closeCdp()
}
