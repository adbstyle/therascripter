// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import Database from 'better-sqlite3'

vi.mock('electron', () => ({ app: {}, BrowserWindow: { getAllWindows: () => [] } }))

import tools from '../../../shared/ai/tools.json'
import {
  AI_DATA,
  AI_INTERNAL_COLUMNS,
  AI_SELECTOR_INPUTS,
  AI_UNSHARED_TABLES,
  renderAiDataMarkdown
} from '../../../shared/ai/inventory'
import { callAiTool, type AiToolContext } from '../aiTools'
import { AiAccessRepository } from '../../db/repositories/AiAccessRepository'
import { AiLiteratureService } from '../AiLiteratureService'
import type { AiLiteratureSearcher } from '../../search/LiteratureSearch'
import { LiteratureRepository } from '../../db/repositories/LiteratureRepository'
import { LiteratureLinkRepository } from '../../db/repositories/LiteratureLinkRepository'
import { AiConnectionService } from '../AiConnectionService'
import { AiReadService } from '../AiReadService'
import { AiRequestService } from '../AiRequestService'
import { AiWriteService } from '../AiWriteService'
import { DossierService } from '../../services/DossierService'
import { NoteService } from '../../services/NoteService'
import { SessionSpeakerService } from '../../services/SessionSpeakerService'
import { SessionRepository } from '../../db/repositories/SessionRepository'
import { SessionDossierRepository } from '../../db/repositories/SessionDossierRepository'
import { applyTestSchema } from '../../db/__tests__/test-utils'

const items = AI_DATA.flatMap((group) => group.items)

/**
 * Spalten, die ein Wort nicht tragen können, weil die Werkzeuge danach filtern
 * oder verbinden. Alles andere, was nicht als lesbar geführt ist, bekommt eines.
 */
const STRUCTURAL = new Set([
  'sessions.status',
  'sessions.deleting_at',
  'notes.unchecked',
  'literature_works.deleting_at',
  'literature_parts.gen',
  'literature_parts.ord',
  'literature_toc.part',
  'literature_toc.para',
  'ai_connection_dossiers.can_write',
  'ai_connections.client',
  'session_speakers.speaker_key',
  'session_speakers.person_id',
  // trägt bereits die ersetzte Angabe des Beispiels
  'sessions.entity_map'
])

/**
 * Füllt jede nicht als lesbar geführte Spalte aller Tabellen mit einem Wort, das
 * nur sie trägt. Leere Tabellen bekommen eine Zeile. Die Liste folgt dem Schema,
 * eine neue Spalte ist damit von selbst dabei.
 */
function fillWithMarkers(
  db: Database.Database,
  links: Record<string, string>
): [string, string[]][] {
  db.pragma('foreign_keys = OFF')
  db.pragma('ignore_check_constraints = ON')
  const readable = new Set(
    items.filter((item) => item.read !== null).flatMap((item) => item.columns)
  )
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .pluck()
    .all()
    .filter((name) => !String(name).startsWith('sqlite_') && !String(name).startsWith('search_fts'))
  const markers: [string, string[]][] = []
  let n = 0
  for (const table of tables as string[]) {
    const columns = db.pragma(`table_info(${table})`) as {
      name: string
      type: string
      pk: number
    }[]
    const values: Record<string, string | number> = {}
    for (const { name, type, pk } of columns) {
      const column = `${table}.${name}`
      if (readable.has(column) || STRUCTURAL.has(column)) continue
      // Schlüssel und Verweise verbinden die Zeilen und bleiben, wie sie sind
      if (pk > 0 || name === 'id' || Object.hasOwn(links, name)) continue
      n += 1
      const number = 9_000_000 + n
      if (/entity_(map|snapshot)$/.test(name)) {
        // Sonst wäre der Eintrag unlesbar
        values[name] = JSON.stringify({
          'PERSON:9': { type: 'PERSON', number: 9, original: `Qq${number}` }
        })
        markers.push([column, [`Qq${number}`]])
      } else if (type === 'INTEGER' || type === 'REAL') {
        values[name] = number
        markers.push([column, [String(number)]])
      } else if (name.endsWith('_at') || name.endsWith('_date')) {
        const year = 1700 + n
        values[name] = `${year}-11-13`
        markers.push([column, [`${year}-11-13`, `13.11.${year}`]])
      } else {
        values[name] = `Qq${number}`
        markers.push([column, [`Qq${number}`]])
      }
    }
    const names = Object.keys(values)
    if (db.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get() === undefined) {
      const row: Record<string, string | number> = {}
      for (const { name, type } of columns) {
        row[name] = values[name] ?? links[name] ?? (type === 'INTEGER' ? 1 : `zeile-${table}`)
      }
      const all = Object.keys(row)
      db.prepare(
        `INSERT INTO ${table} (${all.join(', ')}) VALUES (${all.map(() => '?').join(', ')})`
      ).run(...all.map((name) => row[name]))
    } else if (names.length > 0) {
      db.prepare(`UPDATE ${table} SET ${names.map((name) => `${name} = ?`).join(', ')}`).run(
        ...names.map((name) => values[name])
      )
    }
  }
  db.pragma('ignore_check_constraints = OFF')
  db.pragma('foreign_keys = ON')
  return markers
}

function openDatabase(): Database.Database {
  const db = new Database(':memory:')
  db.pragma('foreign_keys = ON')
  applyTestSchema(db)
  return db
}

describe('Buchführung der KI-Verbindung', () => {
  it('ordnet jede Tabelle und jede Spalte genau einmal ein', () => {
    const db = openDatabase()
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .pluck()
      .all() as string[]
    const listed = [...items.flatMap((item) => item.columns), ...AI_INTERNAL_COLUMNS]
    const columns = tables
      .filter((table) => !AI_UNSHARED_TABLES.includes(table))
      .flatMap((table) =>
        (db.pragma(`table_info(${table})`) as { name: string }[]).map(
          ({ name }) => `${table}.${name}`
        )
      )
    db.close()
    // Neue Tabelle oder Spalte: in src/shared/ai/inventory.ts einordnen
    expect([...listed].sort()).toEqual(columns.sort())
  })

  it('ordnet jede Angabe jedes Werkzeugs ein', () => {
    const listed = new Set([...items.flatMap((item) => item.inputs ?? []), ...AI_SELECTOR_INPUTS])
    const declared = tools.tools.flatMap((tool) =>
      Object.keys(tool.inputSchema.properties).map((input) => `${tool.name}.${input}`)
    )
    expect([...listed].sort()).toEqual(declared.sort())
    // Was ändert, steht unter «Ändern»
    for (const item of items) {
      expect(item.write !== null, item.data).toBe(Boolean(item.inputs ?? item.indirect))
    }
  })

  it('gibt genau die als lesbar geführten Texte heraus', async () => {
    const db = openDatabase()
    const dir = mkdtempSync(join(tmpdir(), 'ai-inventory-'))
    try {
      const dossierService = new DossierService(db)
      const created = dossierService.create({ firstName: 'Zzvorname', lastName: 'Zznachname' })
      if (!created.ok) throw new Error(created.reason)
      const dossier = created.dossier

      const connections = new AiConnectionService(db)
      const accepted = connections.accept('claude-desktop', 'Zzverbindung', [
        { dossierId: dossier.id, right: 'write' }
      ])
      if (!accepted.ok) throw new Error(accepted.reason)

      const sessions = new SessionRepository(db)
      const session = sessions.create({ title: 'Sitzung', type: 'audio' })
      const path = join(dir, 'zzdateipfad.json')
      writeFileSync(
        path,
        JSON.stringify({
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'speakerLabel', attrs: { speaker: 'A', label: 'Person A' } },
                { type: 'text', text: ' Zztranskript' },
                {
                  type: 'placeholderChip',
                  attrs: { entityId: 'e1', type: 'PERSON', number: 1, original: 'Zzersetzt' }
                }
              ]
            },
            {
              type: 'paragraph',
              content: [
                { type: 'speakerLabel', attrs: { speaker: 'B', label: 'Person B' } },
                { type: 'text', text: ' Ja.' }
              ]
            }
          ]
        })
      )
      sessions.update(session.id, {
        status: 'review',
        anonymizedPath: path,
        summary: 'Zzfassung'
      })
      db.prepare("UPDATE dossiers SET diagnoses = 'Zzdiagnose', medication = 'Zzmedikament'").run()
      db.prepare('UPDATE sessions SET entity_map = ?').run(
        JSON.stringify({ 'PERSON:1': { type: 'PERSON', number: 1, original: 'Zzersetzt' } })
      )
      new SessionDossierRepository(db).assign(session.id, dossier.id, new Date().toISOString())
      const speaker = new SessionSpeakerService(db).assign({
        sessionId: session.id,
        dossierId: dossier.id,
        speakerKey: 'A',
        speakerKeys: ['A', 'B'],
        target: { kind: 'newPerson', role: 'Zzrolle' }
      })
      expect(speaker.ok).toBe(true)

      // Ein Dokument, damit auch auffällt, was nur bei Dokumenten hinausginge
      const document = sessions.create({ title: 'Dokument', type: 'pdf' })
      sessions.update(document.id, { status: 'review', anonymizedPath: path })
      new SessionDossierRepository(db).assign(document.id, dossier.id, new Date().toISOString())

      const therapist = new SessionSpeakerService(db).assign({
        sessionId: session.id,
        dossierId: dossier.id,
        speakerKey: 'B',
        speakerKeys: ['A', 'B'],
        target: { kind: 'self' }
      })
      expect(therapist.ok).toBe(true)

      const notes = new NoteService(db)
      const note = notes.create(dossier.id)
      if (!note) throw new Error('Notiz fehlt')
      db.prepare("UPDATE notes SET text = 'Zznotiztext', unchecked = 0").run()

      // Ein Werk am Dossier, eines an einem Eintrag
      const works = new LiteratureRepository(db)
      const links = new LiteratureLinkRepository(db)
      const workIds = ['w-dossier', 'w-eintrag']
      for (const id of workIds) {
        works.create({
          id,
          format: 'pdf',
          fileName: 'original.pdf',
          title: 'Zzwerk',
          author: 'Zzautor',
          year: 2011
        })
        works.startBuild(id, 1, 1, 'text')
        const part = works.claimNextPart(id, 1, ['text'])!
        works.finishPart(part, { state: 'done', text: 'Zzliteratur' })
        works.setToc(id, 1, [{ level: 1, title: 'Zzkapitel', part: 0, para: 0 }])
        works.publish(id)
      }
      links.link('w-dossier', { kind: 'dossier', id: dossier.id })
      links.link('w-eintrag', { kind: 'session', id: session.id })

      const markers = fillWithMarkers(db, {
        work_id: 'w-dossier',
        session_id: session.id,
        dossier_id: dossier.id,
        note_id: note.id,
        connection_id: accepted.connection.id
      })

      const reader = new AiReadService(db)
      const searcher: AiLiteratureSearcher = {
        exact: async () => [],
        complete: async () => ({
          hits: [
            {
              workId: 'w-dossier',
              passages: [{ gen: 1, part: 0, start: 0, end: 11 }],
              kind: 'exact'
            }
          ],
          semantic: 'complete'
        }),
        incomplete: () => new Set()
      }
      const context: AiToolContext = {
        client: 'claude-desktop',
        setupComplete: () => true,
        connections,
        requests: new AiRequestService(() => {}),
        reader,
        literature: new AiLiteratureService(db, () => searcher),
        writer: new AiWriteService(db, reader, () => {}),
        accesses: new AiAccessRepository(db),
        flushEdits: async () => {}
      }
      const calls: [string, Record<string, unknown>][] = [
        ['dossiers_auflisten', {}],
        ['stammdaten_lesen', { dossier_id: dossier.publicId }],
        ['eintraege_auflisten', { dossier_id: dossier.publicId }],
        ['eintrag_lesen', { eintrag_id: session.id }],
        ['eintraege_durchsuchen', { suchtext: 'Zz' }],
        ['notizen_lesen', { dossier_id: dossier.publicId }],
        ['literatur_auflisten', { dossier_id: dossier.publicId }],
        ['literatur_inhaltsverzeichnis', { werk_id: 'w-dossier' }],
        ['literatur_lesen', { werk_id: 'w-dossier' }],
        ['literatur_lesen', { werk_id: 'w-dossier', kapitel: 1, stand: '1' }],
        ['literatur_lesen', { werk_id: 'w-dossier', stelle: 0, stand: '1' }],
        ['literatur_durchsuchen', { suchtext: 'Zz' }]
      ]
      // Jedes lesende Werkzeug ausser der Anfrage, die keine Inhalte nennt
      expect([...new Set(calls.map(([name]) => name))].sort()).toEqual(
        tools.tools
          .filter((tool) => tool.annotations.readOnlyHint && tool.name !== 'verbindung_anfragen')
          .map((tool) => tool.name)
          .sort()
      )
      let answers = ''
      for (const [name, args] of calls) {
        const result = await callAiTool(context, name, args)
        expect(result.isError, `${name}: ${result.text}`).toBe(false)
        answers += `${result.text}\n`
      }

      for (const [column, seen] of markers) {
        for (const marker of seen) expect(answers.includes(marker), column).toBe(false)
      }
      // Was als lesbar geführt ist, kommt an
      for (const sent of [
        'Zztranskript',
        'Zzfassung',
        'Zzdiagnose',
        'Zzmedikament',
        'Zzrolle',
        'Therapeut:in 1',
        'Zznotiztext',
        'Zzwerk',
        'Zzautor',
        'Zzkapitel',
        'Zzliteratur'
      ]) {
        expect(answers, sent).toContain(sent)
      }
      expect(answers).not.toContain('Zzersetzt')
      // Jede neue Zeile in einer Antwort fällt hier auf
      await expect(
        answers
          .replaceAll(session.id, '<eintrag>')
          .replaceAll(document.id, '<dokument>')
          .replaceAll(note.id, '<notiz>')
          .replaceAll(dossier.publicId, '<dossier>')
          .replace(/\d{2}\.\d{2}\.\d{4}/g, '<datum>')
          .replace(/Stand: \S+/g, 'Stand: <stand>')
      ).toMatchFileSnapshot('./aiInventory.answers.txt')
    } finally {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('docs/product/features/ai-data.md entspricht der Buchführung', async () => {
    await expect(renderAiDataMarkdown()).toMatchFileSnapshot(
      '../../../../docs/product/features/ai-data.md'
    )
  })
})
