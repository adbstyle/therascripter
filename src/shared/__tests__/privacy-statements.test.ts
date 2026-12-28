/**
 * Die öffentlichen Datenschutzaussagen (#267, ADR-012): fünf Flächen mit vollem Text,
 * und keine Aussage, die eine Übermittlung ausnahmslos ausschliesst.
 */
import { existsSync, readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { AI_DISCLOSURE, AI_DISCLOSURE_HEADING } from '../ai/disclosure'

const read = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8')

const collapse = (text: string): string => text.replace(/\s+/g, ' ')

const normalize = (text: string): string =>
  collapse(
    text
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/\*\*/g, '')
  )

/** Ausschnitt ab `start` bis vor `end`; fehlt eines von beiden, schlägt der Test fehl. */
function section(path: string, start: string, end: string): string {
  const text = read(path)
  const from = text.indexOf(start)
  expect(from, `${path}: «${start}» fehlt`).toBeGreaterThanOrEqual(0)
  const to = text.indexOf(end, from + start.length)
  expect(to, `${path}: «${end}» fehlt`).toBeGreaterThan(from)
  return normalize(text.slice(from, to))
}

const readmeSection = (): string => section('README.md', `### ${AI_DISCLOSURE_HEADING}`, '\n## ')

const faqSection = (): string =>
  section('website/index.html', '<details id="faq-ki">', '</details>')

const SURFACES: [string, () => string][] = [
  [
    'Daten & Datenschutz und Ersteinrichtung',
    () => AI_DISCLOSURE.map(({ heading, text }) => `${heading} ${text}`).join(' ')
  ],
  ['README', readmeSection],
  ['Startseite', faqSection],
  [
    'Datenschutzerklärung',
    () =>
      section(
        'website/impressum.html',
        'id="ki-verbindungen"',
        'Wie lange die App Daten aufbewahrt'
      )
  ]
]

const REQUIRED: [string, RegExp][] = [
  ['#265', /reiner Text, den (Sie|die nutzende Person) oder eine KI-Anwendung schreiben/],
  ['#265', /alle Patientendossiers der Notiz lesen darf, und nie eine Notiz ohne Patientendossier/],
  ['#265', /Begriffe der Sperrliste, Namen und Geburtsdatum aus den Stammdaten/],
  [
    '#265',
    /Klartext, der in der Notiz selbst oder in den Einträgen dieser Patientendossiers durch einen Platzhalter ersetzt/
  ],
  ['#265', /Namen aus einer gelöschten Sitzung.*die KI-Anwendung liest die Notiz weiterhin/],
  ['#265', /den Text von Notizen ändern/],
  ['#265', /erst, nachdem (Sie|die nutzende Person) sie pseudonymisiert ha(ben|t)/],
  ['#265', /Platzhalter, kann die KI-Anwendung die Notiz weiterhin lesen/],
  ['#265', /Was eine KI-Anwendung in eine Notiz schreibt, pseudonymisiert .{1,20} nicht/],
  ['AC2', /Zusammenfassungen, Transkripte, Notizen und die Rollen der Sprecher/],
  ['AC2', /Diagnosen und Medikation erhält sie unverändert/],
  [
    'AC2',
    /Titel der Einträge, aus den Stammdaten Name, Geburtsdatum und Notiz sowie Audioaufnahmen und Original-PDFs/
  ],
  ['AC3', /Ohne (Ihre )?Freigabe.*keine Inhalte an eine KI-Anwendung heraus/],
  ['AC4', /an ihren Anbieter senden, auch ins Ausland/],
  ['AC6', /Pseudonymisierung kann Angaben übersehen/],
  ['AC7', /Benutzerkonten ohne Administratorrechte/],
  ['AC7', /FileVault/],
  ['AC7', /selbst verschlüsselt sie nicht/],
  ['AC7', /im Klartext lesen, auch eine KI-Anwendung ohne Freigabe/],
  ['AC8', /sofort nach der Pseudonymisierung lesen, noch bevor/],
  ['AC9', /kennzeichnet geänderte Einträge nicht und macht Änderungen nicht rückgängig/],
  ['AC10', /entscheide[nt] und verantworte[nt]/],
  ['AC10', /unter [Ii]hrer Gesetzeslage/],
  ['AC11', /alle Bereiche der KI-Anwendung, auch für ihre Sessions in der Cloud/],
  [
    '#284',
    /Fachliteratur lesen und durchsuchen, die mit ihm oder einem seiner Einträge verknüpft ist/
  ],
  ['#284', /Leserechte, die (Sie|die nutzende Person) früher erteilt/],
  ['#284', /Titel, Autor, Jahr, Inhaltsverzeichnis und den ganzen Text im Originalwortlaut/],
  ['#284', /pseudonymisiert Fachliteratur nicht und wendet die Sperrliste nicht darauf an/]
]

describe.each(SURFACES)('Datenschutzaussagen: %s', (_name, surface) => {
  it.each(REQUIRED)('%s nennt %s', (_ac, pattern) => {
    expect(surface()).toMatch(pattern)
  })

  it('kommt ohne scharfes S aus', () => {
    expect(surface()).not.toContain('\u00DF')
  })
})

describe('README und Startseite übernehmen die App-Aussagen wörtlich', () => {
  const entries = AI_DISCLOSURE.map(({ heading, text }) => `${heading}: ${text}`)

  it('README', () => {
    const expected = [`### ${AI_DISCLOSURE_HEADING}`, ...entries.map((entry) => `- ${entry}`)]
    expect(readmeSection().trim()).toBe(expected.join(' ').replace(/TheraScript/g, 'Therascript'))
  })

  it('Startseite', () => {
    const question = 'Was erhält eine KI-Anwendung, die ich verbinde?'
    expect(faqSection().trim()).toBe([question, ...entries].join(' '))
  })
})

it('die Startseite verspricht den Originalwortlaut nur für Fachliteratur', () => {
  const card = section(
    'website/index.html',
    '<h3>KI-Anwendungen nur mit Ihrer Freigabe</h3>',
    '</article>'
  )
  expect(card).toContain('Verknüpfte Fachliteratur liest sie im Originalwortlaut.')
  expect(card).not.toContain('samt der verknüpften Fachliteratur')
})

/** #278 PC 5: Fachliteratur bleibt, bis das Werk entfernt wird. */
const literatureRetention = (subject: 'Sie' | 'die nutzende Person'): RegExp[] => {
  const remove = subject === 'Sie' ? 'entfernen' : 'entfernt'
  return [
    new RegExp(
      `Originaldatei und Text bleiben lokal gespeichert, bis ${subject} das Werk ${remove} oder TheraScript vollständig ${remove}\\.`
    ),
    /Der Text wird nicht pseudonymisiert\./,
    /Die 24-Stunden-Frist für Original-PDFs gilt für Fachliteratur nicht\./,
    /ein Patientendossier, eine Sitzung oder ein PDF-Dokument, bleibt verknüpfte Fachliteratur erhalten\./
  ]
}

const RETENTION_SURFACES: [string, 'Sie' | 'die nutzende Person', () => string][] = [
  [
    'Daten & Datenschutz',
    'Sie',
    () =>
      section(
        'src/renderer/src/components/settings/DataPrivacySettings.tsx',
        'title="Aufbewahren und Löschen"',
        '</Disclosure>'
      )
  ],
  ['README', 'Sie', () => section('README.md', '- **Aufbewahrung**', '\n## ')],
  [
    'Startseite',
    'Sie',
    () => section('website/index.html', '<h3>Aufbewahrt, bis Sie löschen</h3>', '</article>')
  ],
  [
    'Datenschutzerklärung',
    'die nutzende Person',
    () =>
      section(
        'website/impressum.html',
        'Wie lange die App Daten aufbewahrt',
        '<strong>Suche:</strong>'
      )
  ]
]

describe.each(RETENTION_SURFACES)('Aufbewahrung Fachliteratur: %s', (_name, subject, surface) => {
  it('sagt, wie lange Fachliteratur bleibt', () => {
    for (const pattern of literatureRetention(subject)) expect(surface()).toMatch(pattern)
  })
})

it.each([
  'src/main/ipc/system-handlers.ts',
  'src/renderer/src/components/settings/DataPrivacySettings.tsx'
])('%s nennt die Fachliteratur beim vollständigen Entfernen', (path) => {
  expect(read(path)).toContain('Fachliteratur (Originaldateien und Text)')
})

/** #284: Das Zugriffsprotokoll nennt Werke, nach dem Entfernen ohne Titel. */
describe.each(RETENTION_SURFACES)('Zugriffsprotokoll: %s', (_name, subject, surface) => {
  it('nennt Werke der Fachliteratur', () => {
    const removed = subject === 'Sie' ? 'entfernen Sie ein Werk' : 'entfernt sie ein Werk'
    expect(surface()).toContain('Notizen, Werke der Fachliteratur und Patientendossiers')
    expect(surface()).toContain(`Patientendossier oder ${removed}, zeigt das Protokoll`)
  })
})

it('die Frage zum Speicherort nennt Werke im Zugriffsprotokoll', () => {
  const faq = section('website/index.html', 'Wo werden meine Daten gespeichert?', '</details>')
  expect(faq).toContain('Notizen, Werke der Fachliteratur und Patientendossiers')
  expect(faq).toContain('oder entfernen Sie ein Werk, zeigt das Protokoll')
})

const markdownIn = (dir: string): string[] =>
  readdirSync(join(process.cwd(), dir))
    .filter((name) => name.endsWith('.md'))
    .map((name) => `${dir}/${name}`)

const PUBLIC_FILES = [
  'README.md',
  ...readdirSync(join(process.cwd(), 'website'))
    .filter((name) => name.endsWith('.html'))
    .map((name) => `website/${name}`),
  'scripts/website/og-image.html',
  'src/renderer/src/components/AboutPage.tsx',
  'src/renderer/src/components/FirstLaunchScreen.tsx',
  'src/renderer/src/components/settings/DataPrivacySettings.tsx',
  'src/renderer/src/components/settings/FeedbackSettings.tsx',
  'src/renderer/src/components/dossier/DossierMasterDataForm.tsx',
  ...markdownIn('docs/product/architecture'),
  ...markdownIn('docs/product/features')
]

/** AC5: Formulierungen, die eine Übermittlung ausnahmslos ausschliessen. */
const FORBIDDEN: RegExp[] = [
  /Praxis nicht verlässt/,
  /etwas Ihren Mac verlässt/,
  /Ohne Cloud/,
  /Daten bleiben (auf Ihrem Mac|in Ihrer Hand)/,
  /ausschlie(ss|\u00DF)lich lokal/i,
  /bleiben lokal auf (diesem|Ihrem) Mac(?! gespeichert)/,
  /Inhalte (der Suche )?sendet sie nie weg/,
  /Suchindex (verlassen Ihren Mac nicht|bleiben auf dem Mac)/,
  /Suchanfragen verlassen ihn nicht/,
  /no data leaves the machine/i,
  /all data stays on-device/i,
  /nothing leaves the mac/i
]

describe.each(PUBLIC_FILES)('keine ausnahmslose Aussage: %s', (path) => {
  it('schliesst eine Übermittlung nie ausnahmslos aus', () => {
    const raw = read(path)
    // Roh zusätzlich: og-Meta und alt-Text sind Attribute und fielen mit den Tags weg.
    const texts = [normalize(raw), collapse(raw)]
    for (const pattern of FORBIDDEN) {
      for (const text of texts) expect(text).not.toMatch(pattern)
    }
  })
})

describe('AC1: ADR', () => {
  it('ADR-012 löst ADR-001 ab', () => {
    expect(existsSync(join(process.cwd(), 'docs/product/decisions/012-ai-connections.md'))).toBe(
      true
    )
    const old = read('docs/product/decisions/001-local-only-processing.md')
    expect(old).toContain('Superseded by [ADR-012]')
    expect(old).not.toContain('Nachtrag')
  })
})
