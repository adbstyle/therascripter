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
    for (const item of items) expect(item.write === null).toBe(item.inputs === undefined)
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
            }
          ]
        })
      )
      sessions.update(session.id, { status: 'review', anonymizedPath: path })
      new SessionDossierRepository(db).assign(session.id, dossier.id, new Date().toISOString())
      const speaker = new SessionSpeakerService(db).assign({
        sessionId: session.id,
        dossierId: dossier.id,
        speakerKey: 'A',
        speakerKeys: ['A'],
        target: { kind: 'newPerson', role: 'Zzrolle' }
      })
      expect(speaker.ok).toBe(true)

      const notes = new NoteService(db)
      const note = notes.create(dossier.id)
      if (!note) throw new Error('Notiz fehlt')

      // Jede Textspalte bekommt ein Wort, das nur sie trägt
      const markers: Record<string, string> = {
        'dossiers.first_name': 'Zzvorname',
        'dossiers.last_name': 'Zznachname',
        'dossiers.external_id': 'Zzkennung',
        'dossiers.note': 'Zzstammnotiz',
        'dossiers.diagnoses': 'Zzdiagnose',
        'dossiers.medication': 'Zzmedikament',
        'sessions.title': 'Zztitel',
        'sessions.title_plain': 'Zzklartitel',
        'sessions.summary': 'Zzfassung',
        'sessions.summary_plain': 'Zzklarfassung',
        'sessions.anonymized_path': 'Zztranskript',
        'sessions.audio_path': 'Zztonspur',
        'sessions.pdf_path': 'Zzoriginal',
        'sessions.transcript_path': 'Zzrohtext',
        'sessions.entity_map': 'Zzersetzt',
        'notes.text': 'Zznotiztext',
        'notes.title': 'Zznotiztitel',
        'dossier_people.role': 'Zzrolle'
      }
      const set = (column: string, value = markers[column]): void => {
        const [table, name] = column.split('.')
        const id = table === 'dossiers' ? dossier.id : table === 'notes' ? note.id : session.id
        db.prepare(`UPDATE ${table} SET ${name} = ? WHERE id = ?`).run(value, id)
      }
      db.prepare('UPDATE dossiers SET external_id = ?, external_id_norm = ? WHERE id = ?').run(
        markers['dossiers.external_id'],
        markers['dossiers.external_id'],
        dossier.id
      )
      for (const column of [
        'dossiers.note',
        'dossiers.diagnoses',
        'dossiers.medication',
        'sessions.title',
        'sessions.title_plain',
        'sessions.summary',
        'sessions.summary_plain',
        'sessions.audio_path',
        'sessions.pdf_path',
        'sessions.transcript_path',
        'notes.title',
        'notes.text'
      ]) {
        set(column)
      }
      set(
        'sessions.entity_map',
        JSON.stringify({ 'PERSON:1': { type: 'PERSON', number: 1, original: 'Zzersetzt' } })
      )
      db.prepare('UPDATE notes SET unchecked = 0').run()

      const reader = new AiReadService(db)
      const context: AiToolContext = {
        client: 'claude-desktop',
        setupComplete: () => true,
        connections,
        requests: new AiRequestService(() => {}),
        reader,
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
        ['notizen_lesen', { dossier_id: dossier.publicId }]
      ]
      // Jedes lesende Werkzeug ausser der Anfrage, die keine Inhalte nennt
      expect(calls.map(([name]) => name).sort()).toEqual(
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

      const readable = new Set(
        items.filter((item) => item.read !== null).flatMap((item) => item.columns)
      )
      for (const [column, marker] of Object.entries(markers)) {
        expect(answers.includes(marker), column).toBe(readable.has(column))
      }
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
