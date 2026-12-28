/**
 * Alles an der Demo, was keine Spracherkennung braucht (Epic #172): Patientendossiers
 * mit Zuordnungen, Sprecher, Notizen, Fachliteratur, eine KI-Verbindung und die
 * Zeitpunkte. Von load-demo.mjs nach den Aufnahmen und PDFs aufgerufen.
 *
 * `created`: [{ id, key, tageZurueck, uhrzeit }] der Sitzungen und PDFs, `key` ist die
 * ID aus sitzungen.json bzw. der Dateiname.
 */
import { execFileSync } from 'child_process'
import { randomUUID } from 'crypto'
import { readFileSync } from 'fs'
import { dirname, join, resolve } from 'path'
import { fileURLToPath } from 'url'

const HERE = dirname(fileURLToPath(import.meta.url))
const read = (name) => JSON.parse(readFileSync(join(HERE, name), 'utf8'))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const arg = (v) => JSON.stringify(v)

export function demoDate(tageZurueck, uhrzeit) {
  const d = new Date()
  d.setDate(d.getDate() - tageZurueck)
  const [h, m] = uhrzeit.split(':').map(Number)
  d.setHours(h, m, 0, 0)
  // «Heute» nie in der Zukunft, wenn die Demo am Morgen eingespielt wird
  if (d > new Date()) d.setTime(Date.now() - 60_000)
  return d.toISOString()
}

// ── Sprecher ────────────────────────────────────────────────────────────────

const words = (t) => new Set(t.toLowerCase().match(/\p{L}{3,}/gu) ?? [])

/** Absätze eines Transkripts mit Sprecher-Schlüssel und Klartext. */
function spokenParagraphs(document) {
  return document.content.flatMap((p) => {
    const nodes = p.content ?? []
    const key = nodes.find((n) => n.type === 'speakerLabel')?.attrs.speaker
    if (!key) return []
    const text = nodes
      .map((n) => (n.type === 'placeholderChip' ? n.attrs.original : (n.text ?? '')))
      .join('')
    return [{ key, text }]
  })
}

/**
 * Welcher Schlüssel (A, B, C) welche Rolle ist, entscheidet der Wortlaut: Jeder
 * Absatz stimmt für die Stimme des Beitrags aus sitzungen.json, mit dem er die
 * meisten Wörter teilt. Die Sprechererkennung darf anders zählen als das Skript.
 * Wer zuerst spricht, ist immer die Therapeut:in.
 */
export function speakerRoles(document, sitzung, log) {
  const turns = sitzung.turns.map(([voice, text]) => ({ voice, words: words(text) }))
  const votes = new Map()
  for (const { key, text } of spokenParagraphs(document)) {
    const own = words(text)
    let best = null
    for (const turn of turns) {
      const n = [...own].filter((w) => turn.words.has(w)).length
      if (n > (best?.n ?? 0)) best = { n, role: sitzung.sprecher[turn.voice] }
    }
    const tally = votes.get(key) ?? {}
    if (best) tally[best.role] = (tally[best.role] ?? 0) + best.n
    votes.set(key, tally)
  }
  const roles = new Map()
  for (const [key, tally] of votes) {
    const role = Object.entries(tally).sort((a, b) => b[1] - a[1])[0]?.[0]
    if (role) roles.set(key, role)
    else log(`  WARNUNG «${sitzung.id}»: Sprecher ${key} passt zu keinem Beitrag`)
  }
  const first = votes.keys().next().value
  if (first !== undefined && roles.get(first) !== 'self') {
    log(`  WARNUNG «${sitzung.id}»: erster Sprecher ${first} als Therapeut:in gesetzt`)
    roles.set(first, 'self')
  }
  const expected = new Set(Object.values(sitzung.sprecher))
  const found = new Set(roles.values())
  const missing = [...expected].filter((r) => !found.has(r))
  if (votes.size !== expected.size || missing.length > 0) {
    log(
      `  WARNUNG «${sitzung.id}»: ${votes.size} Sprecher erkannt, ${expected.size} erwartet` +
        (missing.length ? `; ohne Stimme: ${missing.join(', ')}` : '')
    )
  }
  return { roles, keys: [...votes.keys()] }
}

async function assignSpeakers({ evalInApp, log }, sessionId, dossierId, sitzung) {
  const { document } = await evalInApp(`window.api.review.load(${arg(sessionId)})`)
  const { roles, keys } = speakerRoles(document, sitzung, log)
  if (keys.length === 0) {
    log(`  WARNUNG «${sitzung.id}»: keine Sprecher im Transkript, nichts zugeordnet`)
    return
  }
  const [owner] = await evalInApp(`window.api.speakers.people(${arg(dossierId)})`)
  const personByRole = new Map([['klient', owner.id]])
  // Zuerst die Therapeut:in, dann Klient:in 1, dann weitere Personen
  const rank = (r) => (r === 'self' ? 0 : r === 'klient' ? 1 : 2)
  for (const [key, role] of [...roles].sort((a, b) => rank(a[1]) - rank(b[1]))) {
    const personId = personByRole.get(role)
    const target =
      role === 'self'
        ? { kind: 'self' }
        : personId
          ? { kind: 'person', personId }
          : { kind: 'newPerson', role }
    const r = await evalInApp(
      `window.api.speakers.assign(${arg({ sessionId, dossierId, speakerKey: key, speakerKeys: keys, target })})`
    )
    if (!r.ok) throw new Error(`«${sitzung.id}»: Sprecher ${key} nicht zugeordnet: ${arg(r)}`)
    if (target.kind === 'newPerson') personByRole.set(role, r.view.speakers[key].personId)
    log(`  Sprecher ${key} → ${r.view.speakers[key].name}`)
  }
}

// ── Dossiers, Notizen, Literatur ────────────────────────────────────────────

async function createDossiers(ctx, dossiers) {
  const { evalInApp, log, created } = ctx
  const { sitzungen } = read('sitzungen.json')
  const ids = new Map()
  for (const d of dossiers) {
    log(`Patientendossier «${d.lastName}» …`)
    const r = await evalInApp(
      `window.api.dossiers.create(${arg({ firstName: d.firstName, lastName: d.lastName, birthDate: d.birthDate })})`
    )
    if (!r.ok) throw new Error(`Dossier «${d.lastName}» nicht angelegt: ${arg(r)}`)
    const dossierId = r.dossier.id
    ids.set(d.id, dossierId)
    for (const field of ['diagnoses', 'medication', 'note']) {
      if (!d[field]) continue
      const u = await evalInApp(
        `window.api.dossiers.update(${arg(dossierId)}, ${arg({ [field]: d[field] })})`
      )
      if (!u.ok) throw new Error(`«${d.lastName}»: ${field} nicht gespeichert: ${arg(u)}`)
    }
    for (const key of [...d.sitzungen, ...d.pdfs]) {
      const c = created.find((x) => x.key === key)
      if (!c) throw new Error(`Inhalt «${key}» für «${d.lastName}» nicht gefunden`)
      const a = await evalInApp(`window.api.dossiers.assign(${arg(c.id)}, ${arg(dossierId)})`)
      if (!a.ok) throw new Error(`«${d.lastName}»: «${key}» nicht zugeordnet: ${arg(a)}`)
      const sitzung = sitzungen.find((s) => s.id === key)
      if (sitzung) await assignSpeakers(ctx, c.id, dossierId, sitzung)
    }
  }
  return ids
}

async function createNotes({ evalInApp, log, pseudonymize }, dossierIds) {
  const notes = []
  for (const n of read('notizen.json').notizen) {
    log(`Notiz «${n.titel}» …`)
    const note = await evalInApp(
      `window.api.notes.create(${arg({ dossierId: dossierIds.get(n.dossier) })})`
    )
    if (!note) throw new Error(`Notiz «${n.titel}» nicht angelegt`)
    const saved = await evalInApp(
      `window.api.notes.save(${arg({ id: note.id, baseRev: note.rev, text: n.text })})`
    )
    if (!saved.ok) throw new Error(`Notiz «${n.titel}» nicht gespeichert: ${saved.reason}`)
    await evalInApp(`window.api.notes.setTitle(${arg(note.id)}, ${arg(n.titel)})`)
    if (pseudonymize) await pseudonymizeNote(evalInApp, log, note.id, n.titel)
    // Nach n: dort steht unter «id» der Schlüssel aus notizen.json
    notes.push({ ...n, id: note.id })
  }
  return notes
}

async function pseudonymizeNote(evalInApp, log, noteId, titel) {
  await evalInApp(`window.api.notes.pseudonymize(${arg(noteId)})`)
  const deadline = Date.now() + 900_000
  while (Date.now() < deadline) {
    const s = await evalInApp(`window.api.notes.getPseudonymizeState(${arg(noteId)})`)
    if (s.state === 'done') return log(`  ${s.count} Platzhalter`)
    if (s.state === 'failed') throw new Error(`Notiz «${titel}» nicht pseudonymisiert`)
    await sleep(1000)
  }
  throw new Error(`Notiz «${titel}»: Pseudonymisierung nicht fertig`)
}

async function createLiterature({ evalInApp, log, assets, created }, dossierIds) {
  const works = []
  for (const w of read('literatur/literatur.json').werke) {
    log(`Werk «${w.titel}» …`)
    const file = resolve(assets, 'literatur', w.datei)
    const r = await evalInApp(`window.api.literature.import(${arg([file])})`)
    const id = r.imported[0]?.id
    if (!id) throw new Error(`«${w.datei}» nicht hinzugefügt: ${arg(r.failed)}`)
    await evalInApp(
      `window.api.literature.update(${arg(id)}, ${arg({ title: w.titel, author: w.autor, year: w.jahr })})`
    )
    const targets = [
      ...w.dossiers.map((key) => ({ kind: 'dossier', id: dossierIds.get(key) })),
      ...w.sitzungen.map((key) => ({ kind: 'session', id: created.find((c) => c.key === key).id }))
    ]
    for (const target of targets) {
      const l = await evalInApp(`window.api.literature.link(${arg(id)}, ${arg(target)})`)
      if (!l.ok) throw new Error(`«${w.titel}» nicht verknüpft: ${arg(l)}`)
    }
    works.push({ ...w, id })
  }
  // Text übernehmen (ohne Modell); die Vektoren der Suche folgen, wenn das Suchmodell da ist
  const deadline = Date.now() + 180_000
  for (;;) {
    const list = await evalInApp('window.api.literature.list()')
    const failed = list.find((w) => w.processing.state === 'failed')
    if (failed) throw new Error(`«${failed.title}» nicht verarbeitet: ${failed.processing.reason}`)
    const ready = list.every((w) => w.processing.state === 'ready')
    if (ready && list.every((w) => w.search !== 'pending')) break
    if (Date.now() > deadline) {
      if (!ready) throw new Error('Fachliteratur nicht innerhalb von 3 min verarbeitet')
      log('  WARNUNG: Fachliteratur noch nicht für die Suche aufbereitet (Suchmodell?)')
      break
    }
    await sleep(2000)
  }
  return works
}

// ── Datenbank ───────────────────────────────────────────────────────────────

const q = (v) => `'${String(v).replace(/'/g, "''")}'`

/** KI-Verbindung (ohne signierte KI-Anwendung gibt es keinen Weg über die App) und Zeitpunkte. */
function writeDatabase({ db, created }, kiVerbindung, dossierIds, notes, works) {
  const now = new Date().toISOString()
  const connection = randomUUID()
  const sql = [
    ...created.map(
      (c) =>
        `UPDATE sessions SET created_at=${q(demoDate(c.tageZurueck, c.uhrzeit))} WHERE id=${q(c.id)};`
    ),
    ...notes.map((n) => {
      const at = q(demoDate(n.tageZurueck, n.uhrzeit))
      return `UPDATE notes SET created_at=${at}, updated_at=${at},
        processed_at=CASE WHEN processed_at IS NULL THEN NULL ELSE ${at} END WHERE id=${q(n.id)};`
    }),
    ...works.map(
      (w) =>
        `UPDATE literature_works SET created_at=${q(demoDate(w.tageZurueck, '08:30'))} WHERE id=${q(w.id)};`
    ),
    // name_norm wie AiConnectionService (normalizeDossierKey) für diesen Namen
    `INSERT INTO ai_connections (id, client, name, name_norm, created_at, updated_at)
       VALUES (${q(connection)}, ${q(kiVerbindung.client)}, ${q(kiVerbindung.name)},
       ${q(kiVerbindung.name.toLowerCase())}, ${q(now)}, ${q(now)});`,
    ...Object.entries(kiVerbindung.rechte).map(
      ([key, right]) =>
        `INSERT INTO ai_connection_dossiers (connection_id, dossier_id, can_write)
           VALUES (${q(connection)}, ${q(dossierIds.get(key))}, ${right === 'write' ? 1 : 0});`
    )
  ].join('\n')
  // Die App schreibt nebenher (Suchindex): auf die Sperre warten statt abbrechen
  execFileSync('sqlite3', ['-bail', '-cmd', '.timeout 10000', db], { input: sql })
}

export async function applyExtras({ pseudonymize = true, ...rest }) {
  const ctx = { pseudonymize, ...rest }
  const { dossiers, kiVerbindung } = read('dossiers.json')
  const dossierIds = await createDossiers(ctx, dossiers)
  const notes = await createNotes(ctx, dossierIds)
  const works = await createLiterature(ctx, dossierIds)
  if (!ctx.db) {
    ctx.log('WARNUNG: ohne --db keine KI-Verbindung und alle Zeitpunkte «jetzt»')
    return
  }
  ctx.log('Zeitpunkte und KI-Verbindung schreiben …')
  writeDatabase(ctx, kiVerbindung, dossierIds, notes, works)
}
