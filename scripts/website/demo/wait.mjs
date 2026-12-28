#!/usr/bin/env node
/**
 * Wartet auf die Demo-Instanz (für capture-all.sh).
 *
 * Usage: CDP_PORT=9224 node scripts/website/demo/wait.mjs app
 *        CDP_PORT=9224 node scripts/website/demo/wait.mjs search <therascript.db>
 *
 * app:    die Oberfläche ist geladen.
 * search: alle Sitzungen, Notizen und Werke haben Vektoren für die Suche nach Bedeutung.
 *         Fehlt das Suchmodell, bricht der Lauf ab (die Bilder zeigten eine Fehlermeldung);
 *         ALLOW_NO_SEARCH_MODEL=1 macht trotzdem weiter.
 */
import { execFileSync } from 'child_process'
import { evalInApp, closeCdp } from '../../e2e/cdp.mjs'
import { assertDemoInstance } from './guard.mjs'

const [MODE, DB] = process.argv.slice(2)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Offene Einträge: ohne Textindex oder ohne Vektoren. */
const PENDING = `SELECT
  (SELECT count(*) FROM sessions s LEFT JOIN search_index_state i ON i.session_id = s.id
    WHERE s.status = 'review' AND s.deleting_at IS NULL
      AND (i.vec_gen IS NULL OR i.vec_gen <> i.text_gen))
  + (SELECT count(*) FROM notes WHERE indexed_rev <> rev)
  + (SELECT count(*) FROM note_chunks WHERE para_from IS NOT NULL AND vec IS NULL)
  + (SELECT count(*) FROM literature_works w LEFT JOIN literature_index i ON i.work_id = w.id
      WHERE w.deleting_at IS NULL AND (i.vec_done IS NULL OR i.vec_done = 0))`

async function waitForApp() {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    const ready = await evalInApp(
      `!!window.api && !!document.querySelector('nav[aria-label="Seitenleiste"] button')`
    ).catch(() => false)
    if (ready) return
    await sleep(500)
  }
  throw new Error('Die Oberfläche der Demo-Instanz erscheint nicht')
}

async function waitForSearch() {
  if (!DB) throw new Error('Usage: wait.mjs search <therascript.db>')
  const { semantic } = await evalInApp('window.api.search.open()')
  if (semantic === 'model-missing') {
    const hinweis = 'Das Suchmodell fehlt unter ~/.therascript/models'
    if (!process.env.ALLOW_NO_SEARCH_MODEL) throw new Error(hinweis)
    console.warn(`  Warnung: ${hinweis}; suche-* und bedeutung-* zeigen eine Fehlermeldung`)
    return
  }
  const deadline = Date.now() + 1_200_000
  let last
  while (Date.now() < deadline) {
    const open = Number(execFileSync('sqlite3', ['-cmd', '.timeout 10000', DB, PENDING]))
    if (open === 0) return console.log('  Suche bereit')
    if (open !== last) console.log(`  Warte auf die Suche: ${(last = open)} offen`)
    await sleep(3000)
  }
  throw new Error('Die Vektoren der Suche sind nach 20 min nicht fertig')
}

try {
  await assertDemoInstance(evalInApp)
  await waitForApp()
  if (MODE === 'search') await waitForSearch()
} finally {
  closeCdp()
}
