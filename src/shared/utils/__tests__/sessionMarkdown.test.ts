import { describe, it, expect } from 'vitest'
import {
  buildNoteMarkdown,
  buildSessionMarkdown,
  noteMarkdownFileName,
  sessionMarkdownFileName,
  type MarkdownDossier,
  type SessionMarkdownInput
} from '../sessionMarkdown'
import { speakerScopeNote } from '../speakerNames'
import { buildTipTapDocument } from '../../../main/ml/tiptap-builder'
import { buildEntityMap } from '../../../main/ml/entity-map-builder'
import type { TranscriptSegment } from '../../types'
import type { MergedEntity } from '../../types/NerTypes'

const RUTH: MarkdownDossier = {
  firstName: 'Ruth',
  lastName: 'Gerber',
  publicId: 'M8PQ-6RST',
  birthDate: '1984-03-09',
  diagnoses: 'F41.1 Generalisierte Angststörung',
  medication: 'Sertralin 50 mg',
  note: 'Zuweisung durch Hausarzt'
}

const MAX: MarkdownDossier = {
  firstName: 'Max',
  lastName: 'Gerber',
  publicId: 'G7BC-3DFH',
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
  it('builds date heading, view, dossier, summary and transcript in that order', () => {
    expect(buildSessionMarkdown(input())).toBe(
      [
        '# Sitzung vom 12.12.2026',
        '',
        'Ansicht: pseudonymisiert',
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
    for (const secret of ['Ruth Gerber', 'M8PQ-6RST', '09.03.1984', '1984-03-09', 'Hausarzt']) {
      expect(md).not.toContain(secret)
    }
    expect(md).not.toContain('Ruth')
  })

  it('Klartext view: all master data, clear names in the transcript', () => {
    const md = buildSessionMarkdown(input({ viewMode: 'plain', summary: 'Ruth berichtet.' }))
    expect(md).toContain('# Sitzung vom 12.12.2026\n\nAnsicht: Klartext\n')
    expect(md).toContain('## Patientendossier: Ruth Gerber')
    expect(md).toContain('**Dossier-ID:**\nM8PQ-6RST')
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
    expect(md).toContain('## Patientendossier: Max Gerber\n\n**Dossier-ID:**\nG7BC-3DFH')
  })

  it('omits the dossier section without assignment and the summary when there is none', () => {
    for (const summary of [null, '', '   ']) {
      const md = buildSessionMarkdown(input({ dossiers: [], summary }))
      expect(md).not.toContain('## Patientendossier')
      expect(md).not.toContain('## Zusammenfassung')
    }
  })

  it('names assigned speakers and keeps the label of the others', () => {
    const md = buildSessionMarkdown(input({ speakerNames: { B: 'Klient:in 1' } }))
    expect(md).toContain(
      '## Transkript\n\n[Person A]: Wie geht es Ihnen, [PERSON 1]?\n\n[Klient:in 1]: Seit Montag besser.\n'
    )
  })

  it('has no speaker note without transcript text', () => {
    const md = buildSessionMarkdown(
      input({
        transcript: { type: 'doc', content: [{ type: 'paragraph' }] },
        speakerNames: { B: 'Klient:in 1' },
        speakerScopeNote: 'Sprechernamen aus der Sicht von X.'
      })
    )
    expect(md).toMatch(/## Transkript\n$/)
  })

  it('two dossiers: the note under «Transkript» quotes the heading of its dossier', () => {
    const speakerNames = { B: 'Partner:in 1' }
    const note = (viewMode: 'plain' | 'pseudonymized'): string | null =>
      speakerScopeNote({
        form: 'markdown',
        viewMode,
        speakerNames,
        dossiers: [
          { id: 'ruth', ...RUTH },
          { id: 'max', ...MAX }
        ],
        dossierId: 'max'
      })
    const build = (viewMode: 'plain' | 'pseudonymized'): string =>
      buildSessionMarkdown(
        input({
          viewMode,
          summary: null,
          dossiers: [RUTH, MAX],
          speakerNames,
          speakerScopeNote: note(viewMode)
        })
      )

    const pseudonymized = build('pseudonymized')
    expect(pseudonymized).toContain('\n## Patientendossier 2\n')
    expect(pseudonymized).toContain(
      '## Transkript\n\nSprechernamen aus der Sicht von «Patientendossier 2».\n\n[Person A]:'
    )
    expect(pseudonymized).toContain('[Partner:in 1]: Seit Montag besser.')
    expect(pseudonymized).not.toContain('Gerber')

    const plain = build('plain')
    expect(plain).toContain('\n## Patientendossier: Max Gerber\n')
    expect(plain).toContain(
      '## Transkript\n\nSprechernamen aus der Sicht von «Patientendossier: Max Gerber».\n\n[Person A]:'
    )
  })

  it('PDF: heading names the document, transcript has no speakers', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Seite eins.' }] },
        { type: 'paragraph' },
        { type: 'paragraph', content: [{ type: 'text', text: 'Seite zwei.' }] }
      ]
    }
    const md = buildSessionMarkdown(input({ sessionType: 'pdf', transcript: doc, dossiers: [] }))
    expect(md).toContain('# Dokument vom 12.12.2026\n')
    expect(md).toContain('## Transkript\n\nSeite eins.\n\nSeite zwei.\n')
  })

  it('empty transcript still yields a valid file', () => {
    const md = buildSessionMarkdown(
      input({ transcript: { type: 'doc', content: [{ type: 'paragraph' }] }, dossiers: [] })
    )
    expect(md.endsWith('## Transkript\n')).toBe(true)
  })
})

describe('sessionMarkdownFileName', () => {
  // Lokale Zeit, unabhängig von der Zeitzone des Testrechners
  const createdAt = new Date(2026, 11, 2, 9, 5).toISOString()

  it('names kind and local time, never the title', () => {
    expect(sessionMarkdownFileName({ sessionType: 'audio', createdAt, documentDate: null })).toBe(
      'Sitzung 02.12.2026 09.05.md'
    )
    expect(sessionMarkdownFileName({ sessionType: 'pdf', createdAt, documentDate: null })).toBe(
      'Dokument 02.12.2026 09.05.md'
    )
  })

  it('uses the document date of a PDF without the import time', () => {
    expect(
      sessionMarkdownFileName({ sessionType: 'pdf', createdAt, documentDate: '2025-03-04' })
    ).toBe('Dokument 04.03.2025.md')
  })
})

describe('buildNoteMarkdown', () => {
  const input = {
    createdAt: new Date(2026, 11, 26, 21, 57).toISOString(),
    viewMode: 'pseudonymized' as const,
    pseudonymized: false,
    text: 'Gespräch mit Ruth\nZweite Zeile',
    dossiers: [RUTH]
  }

  it('never calls unprocessed text pseudonymized and omits identifying master data', () => {
    const markdown = buildNoteMarkdown(input)
    expect(markdown).toContain('# Notiz vom 26.12.2026')
    expect(markdown).not.toContain('pseudonymisiert')
    expect(markdown).not.toContain('Gerber')
    expect(markdown).toContain('## Notiz\n\nGespräch mit Ruth\nZweite Zeile\n')
    expect(buildNoteMarkdown({ ...input, pseudonymized: true })).toContain(
      'Ansicht: pseudonymisiert'
    )
    expect(buildNoteMarkdown({ ...input, viewMode: 'plain' })).toContain('Ansicht: Klartext')
  })

  it('names the file by local time', () => {
    expect(noteMarkdownFileName(input.createdAt)).toBe('Notiz 26.12.2026 21.57.md')
  })
})
