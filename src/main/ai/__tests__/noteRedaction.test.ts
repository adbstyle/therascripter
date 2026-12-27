// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import Database from 'better-sqlite3'

vi.mock('electron', () => ({ app: {}, BrowserWindow: { getAllWindows: () => [] } }))

import { createNoteRedactor, dateSpellings } from '../noteRedaction'
import { createRedactor } from '../aiRedaction'
import { NoteRepository } from '../../db/repositories/NoteRepository'
import { applyTestSchema } from '../../db/__tests__/test-utils'

describe('noteRedaction (#265 AK 12)', () => {
  it.each([
    '1980-02-05',
    '05.02.1980',
    '5.2.80',
    '5.2. 1980',
    '05-02-1980',
    '5/2/1980',
    '5. Februar 1980',
    '5.Februar 1980',
    '5. Feb. 1980',
    '5. Feb 1980',
    '5 Feb 1980'
  ])('verdeckt das Geburtsdatum in der Schreibweise %s', (written) => {
    const redact = createRedactor({
      document: {},
      entityMap: Object.fromEntries(
        dateSpellings('1980-02-05').map((original, i) => [i, { original, type: 'DATUM' }])
      ),
      snapshots: [],
      blocklist: []
    })
    expect(redact(`geb. ${written} in Bern`)).toBe('geb. [DATUM] in Bern')
  })

  it('schwärzt weiter mit Name und Geburtsdatum eines gelösten Patientendossiers', () => {
    const db = new Database(':memory:')
    db.pragma('foreign_keys = ON')
    applyTestSchema(db)
    const dossier = db.prepare(
      `INSERT INTO dossiers (id, first_name, last_name, first_name_norm, last_name_norm,
         birth_date, public_id, created_at, updated_at)
       VALUES (?, ?, ?, '', '', ?, ?, 't', 't')`
    )
    dossier.run('a', 'Anna', 'Muster', '1980-03-05', 'A')
    dossier.run('b', 'Beat', 'Keller', null, 'B')
    const notes = new NoteRepository(db)
    notes.insert('n', 'Anna Muster, geb. 5.3.1980', ['a', 'b'])
    const shown = (): string => createNoteRedactor(db, 'n', [])(notes.find('n')!.text)

    notes.unassign('n', 'a')

    expect(shown()).toBe('[PERSON], geb. [DATUM]')
    db.close()
  })
})
