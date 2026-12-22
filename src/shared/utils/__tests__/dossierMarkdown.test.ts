import { describe, it, expect } from 'vitest'
import {
  buildDossierMarkdown,
  PLACEHOLDER_SCOPE_NOTE,
  type DossierMarkdownEntry
} from '../dossierMarkdown'
import type { MarkdownDossier } from '../sessionMarkdown'

const RUTH: MarkdownDossier = {
  firstName: 'Ruth',
  lastName: 'Gerber',
  externalId: 'P-17',
  birthDate: '1984-03-09',
  diagnoses: 'F41.1 Generalisierte Angststörung',
  medication: 'Sertralin 50 mg',
  note: 'Zuweisung durch Hausarzt'
}

function transcript(original: string): unknown {
  return {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'speakerLabel', attrs: { speaker: 'A', label: 'Person A' } },
          { type: 'text', text: ' ' },
          { type: 'timestamp', attrs: { seconds: 0, formatted: '00:00:00' } },
          { type: 'text', text: 'Grüezi ' },
          { type: 'placeholderChip', attrs: { type: 'PERSON', number: 1, original } },
          { type: 'text', text: '.' }
        ]
      }
    ]
  }
}

const ENTRIES: DossierMarkdownEntry[] = [
  {
    title: 'Erstgespräch',
    sessionType: 'audio',
    day: '2026-11-10',
    summary: 'Schlafprobleme seit Montag.',
    transcript: transcript('Ruth')
  },
  {
    title: ' ',
    sessionType: 'pdf',
    day: '2026-12-01',
    summary: null,
    transcript: transcript('Max')
  }
]

describe('buildDossierMarkdown (#247)', () => {
  it('pseudonymized: neutral heading, scope note, only diagnoses and medication', () => {
    expect(
      buildDossierMarkdown({ dossier: RUTH, viewMode: 'pseudonymized', entries: ENTRIES })
    ).toBe(
      `# Patientendossier

Ansicht: pseudonymisiert

Platzhalter wie [PERSON 1] und Sprecher wie «Person A» gelten nur innerhalb ihres Eintrags. Sprecher mit Rolle und Nummer wie «Klient:in 1» sind in der ganzen Datei dieselbe Person. Ausgenommen ist Text, der aus einer anderen Sitzung eingefügt wurde.

## Stammdaten

**Diagnosen:**
F41.1 Generalisierte Angststörung

**Medikation:**
Sertralin 50 mg

## Erstgespräch

Sitzung vom 10.11.2026

### Zusammenfassung

Schlafprobleme seit Montag.

### Transkript

[Person A]: Grüezi [PERSON 1].

## Transkription ohne Titel

Dokument vom 01.12.2026

### Transkript

[Person A]: Grüezi [PERSON 1].
`
    )
  })

  it('plain: name, all master data and originals', () => {
    const md = buildDossierMarkdown({ dossier: RUTH, viewMode: 'plain', entries: ENTRIES })
    expect(md).toContain('# Patientendossier: Ruth Gerber\n\nAnsicht: Klartext')
    expect(md).toContain('**Patientendossier-ID:**\nP-17')
    expect(md).toContain('**Geburtsdatum:**\n09.03.1984')
    expect(md).toContain('**Notiz:**\nZuweisung durch Hausarzt')
    expect(md).toContain('Grüezi Ruth.')
    expect(md).toContain('Grüezi Max.')
    // AK 3 gilt in beiden Ansichten: ein Chip ohne Original bleibt ein Platzhalter
    expect(md).toContain(PLACEHOLDER_SCOPE_NOTE)
  })

  it('names assigned speakers per entry', () => {
    const [first, second] = ENTRIES
    const entries = [{ ...first, speakerNames: { A: 'Klient:in 1' } }, second]
    const md = buildDossierMarkdown({ dossier: RUTH, viewMode: 'pseudonymized', entries })
    expect(md.match(/^\[.+?\]:/gm)).toEqual(['[Klient:in 1]:', '[Person A]:'])
  })

  it('a dossier without finished entries still has its master data', () => {
    const md = buildDossierMarkdown({ dossier: RUTH, viewMode: 'pseudonymized', entries: [] })
    expect(md.endsWith('**Medikation:**\nSertralin 50 mg\n')).toBe(true)
  })
})
