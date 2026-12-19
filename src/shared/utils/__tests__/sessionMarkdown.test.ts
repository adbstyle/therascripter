import { describe, it, expect } from 'vitest'
import {
  buildSessionMarkdown,
  sessionMarkdownFileName,
  type MarkdownDossier,
  type SessionMarkdownInput
} from '../sessionMarkdown'
import { buildTipTapDocument } from '../../../main/ml/tiptap-builder'
import { buildEntityMap } from '../../../main/ml/entity-map-builder'
import type { TranscriptSegment } from '../../types'
import type { MergedEntity } from '../../types/NerTypes'

const RUTH: MarkdownDossier = {
  firstName: 'Ruth',
  lastName: 'Gerber',
  externalId: 'P-17',
  birthDate: '1984-03-09',
  diagnoses: 'F41.1 Generalisierte Angststörung',
  medication: 'Sertralin 50 mg',
  note: 'Zuweisung durch Hausarzt'
}

const MAX: MarkdownDossier = {
  firstName: 'Max',
  lastName: 'Gerber',
  externalId: null,
  birthDate: null,
  diagnoses: '',
  medication: '',
  note: ''
}

/** Zwei Sprecher mit Zeitmarke, ein Name als Chip — so baut die Pipeline das Dokument. */
function transcript(): unknown {
  const segments: TranscriptSegment[] = [
    { speaker: 'Person A', start: 0, end: 3, text: 'Wie geht es Ihnen, Ruth?' },
    { speaker: 'Person B', start: 75, end: 80, text: 'Seit Montag besser.' }
  ]
  const entities: MergedEntity[] = [
    { text: 'Ruth', type: 'PERSON', source: 'ner', segmentIndex: 0, charStart: 19, charEnd: 23 }
  ]
  const entityMap = buildEntityMap(entities)
  return buildTipTapDocument(segments, entityMap, entities, 2)
}

function input(overrides: Partial<SessionMarkdownInput> = {}): SessionMarkdownInput {
  return {
    title: 'Erstgespräch',
    sessionType: 'audio',
    day: '2026-12-12',
    viewMode: 'pseudonymized',
    summary: '[PERSON 1] berichtet von Schlafproblemen.',
    transcript: transcript(),
    dossiers: [RUTH],
    ...overrides
  }
}

describe('buildSessionMarkdown', () => {
  it('builds title, date line, dossier, summary and transcript in that order', () => {
    expect(buildSessionMarkdown(input())).toBe(
      [
        '# Erstgespräch',
        '',
        'Sitzung vom 12.12.2026 · Ansicht: pseudonymisiert',
        '',
        '## Patientendossier',
        '',
        '**Diagnosen:**',
        'F41.1 Generalisierte Angststörung',
        '',
        '**Medikation:**',
        'Sertralin 50 mg',
        '',
        '## Zusammenfassung',
        '',
        '[PERSON 1] berichtet von Schlafproblemen.',
        '',
        '## Transkript',
        '',
        '[Person A]: Wie geht es Ihnen, [PERSON 1]?',
        '',
        '[Person B]: Seit Montag besser.',
        ''
      ].join('\n')
    )
  })

  it('keeps speakers but drops timestamps from the transcript', () => {
    const md = buildSessionMarkdown(input())
    expect(md).toContain('[Person B]: Seit Montag besser.')
    expect(md).not.toMatch(/\[\d\d:\d\d:\d\d\]/)
  })

  it('pseudonymized view: only diagnoses and medication, never name, id, birth date or note', () => {
    const md = buildSessionMarkdown(input())
    for (const secret of ['Ruth Gerber', 'P-17', '09.03.1984', '1984-03-09', 'Hausarzt']) {
      expect(md).not.toContain(secret)
    }
    expect(md).not.toContain('Ruth')
  })

  it('Klartext view: all master data, clear names in the transcript', () => {
    const md = buildSessionMarkdown(input({ viewMode: 'plain', summary: 'Ruth berichtet.' }))
    expect(md).toContain('Sitzung vom 12.12.2026 · Ansicht: Klartext')
    expect(md).toContain('## Patientendossier: Ruth Gerber')
    expect(md).toContain('**Patientendossier-ID:**\nP-17')
    expect(md).toContain('**Geburtsdatum:**\n09.03.1984')
    expect(md).toContain('**Notiz:**\nZuweisung durch Hausarzt')
    expect(md).toContain('[Person A]: Wie geht es Ihnen, Ruth?')
  })

  it('numbers several dossiers in the pseudonymized view so each block is distinguishable', () => {
    const md = buildSessionMarkdown(input({ dossiers: [RUTH, MAX] }))
    expect(md).toContain('## Patientendossier 1\n\n**Diagnosen:**')
    expect(md).toContain('## Patientendossier 2\n\nKeine Diagnosen oder Medikation erfasst.')
  })

  it('names each dossier in the Klartext view', () => {
    const md = buildSessionMarkdown(input({ viewMode: 'plain', dossiers: [RUTH, MAX] }))
    expect(md).toContain('## Patientendossier: Ruth Gerber')
    expect(md).toContain('## Patientendossier: Max Gerber\n\nKeine weiteren Angaben erfasst.')
  })

  it('omits the dossier section without assignment and the summary when there is none', () => {
    for (const summary of [null, '', '   ']) {
      const md = buildSessionMarkdown(input({ dossiers: [], summary }))
      expect(md).not.toContain('## Patientendossier')
      expect(md).not.toContain('## Zusammenfassung')
    }
  })

  it('PDF: date line names the document, transcript has no speakers', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Seite eins.' }] },
        { type: 'paragraph' },
        { type: 'paragraph', content: [{ type: 'text', text: 'Seite zwei.' }] }
      ]
    }
    const md = buildSessionMarkdown(input({ sessionType: 'pdf', transcript: doc, dossiers: [] }))
    expect(md).toContain('Dokument vom 12.12.2026')
    expect(md).toContain('## Transkript\n\nSeite eins.\n\nSeite zwei.\n')
  })

  it('empty transcript still yields a valid file', () => {
    const md = buildSessionMarkdown(
      input({ transcript: { type: 'doc', content: [{ type: 'paragraph' }] }, dossiers: [] })
    )
    expect(md.endsWith('## Transkript\n')).toBe(true)
  })

  it('falls back to a neutral title', () => {
    expect(buildSessionMarkdown(input({ title: '  ' }))).toMatch(/^# Transkription ohne Titel\n/)
  })
})

describe('sessionMarkdownFileName', () => {
  it('uses the title as shown', () => {
    expect(sessionMarkdownFileName('Erstgespräch mit [PERSON 1]')).toBe(
      'Erstgespräch mit [PERSON 1].md'
    )
  })

  it('replaces path separators and control characters, strips a leading dot', () => {
    expect(sessionMarkdownFileName('a/b:c\\d')).toBe('a-b-c-d.md')
    expect(sessionMarkdownFileName('Zeile\neins\ttab')).toBe('Zeile eins tab.md')
    expect(sessionMarkdownFileName('..versteckt')).toBe('versteckt.md')
  })

  it('falls back for empty or unusable titles', () => {
    expect(sessionMarkdownFileName('')).toBe('Transkription ohne Titel.md')
    expect(sessionMarkdownFileName('...')).toBe('Transkription ohne Titel.md')
  })

  it('caps the length in UTF-8 bytes without splitting a character', () => {
    expect(sessionMarkdownFileName('ä'.repeat(300))).toBe(`${'ä'.repeat(100)}.md`)
    expect(sessionMarkdownFileName('😀'.repeat(100))).toBe(`${'😀'.repeat(50)}.md`)
    expect(sessionMarkdownFileName('a'.repeat(300))).toBe(`${'a'.repeat(200)}.md`)
  })
})
