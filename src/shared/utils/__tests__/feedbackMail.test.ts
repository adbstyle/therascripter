import { describe, it, expect } from 'vitest'
import { buildFeedbackMailto, technicalInfoLine } from '../feedbackMail'

const technical = { version: '0.13.0', osVersion: '26.2', chip: 'Apple M3', totalMemoryGB: 16 }

function parse(url: string): { to: string; subject: string; body: string } {
  const [head, query] = url.split('?')
  const params = Object.fromEntries(query.split('&').map((p) => p.split('=')))
  return {
    to: head.replace('mailto:', ''),
    subject: decodeURIComponent(params.subject),
    body: decodeURIComponent(params.body)
  }
}

describe('technicalInfoLine', () => {
  it('nennt App, macOS, Chip und Arbeitsspeicher', () => {
    expect(technicalInfoLine(technical)).toBe(
      'TheraScript 0.13.0 · macOS 26.2 · Apple M3 · 16 GB RAM'
    )
  })

  it('lässt ohne Version den App-Teil weg und schreibt nie «macOS Darwin»', () => {
    expect(
      technicalInfoLine({ osVersion: 'Darwin 25.0.0', chip: 'Apple M1', totalMemoryGB: 8 })
    ).toBe('Darwin 25.0.0 · Apple M1 · 8 GB RAM')
  })
})

describe('buildFeedbackMailto', () => {
  it('kodiert Umlaute, «&», «+» und Leerzeichen und schreibt Umbrüche als CRLF', () => {
    const text = 'Für Müller & Co: 1+1\nzweite Zeile\r\ndritte\rvierte?'
    const url = buildFeedbackMailto({ kind: 'idea', text, includeTechnicalInfo: false }, technical)

    expect(url).not.toMatch(/[ +\n\r]/)
    expect(url.split('&')).toHaveLength(2)
    expect(parse(url)).toEqual({
      to: 'therascript.flatworm325@passmail.com',
      subject: 'TheraScript Feedback: Idee',
      body: 'Für Müller & Co: 1+1\r\nzweite Zeile\r\ndritte\r\nvierte?'
    })
  })

  it('hängt die technischen Angaben nur an, wenn angekreuzt', () => {
    const input = { kind: 'problem', text: 'Geht nicht', includeTechnicalInfo: true } as const

    expect(parse(buildFeedbackMailto(input, technical))).toMatchObject({
      subject: 'TheraScript Feedback: Problem',
      body:
        'Geht nicht\r\n\r\nTechnische Angaben:\r\n' +
        'TheraScript 0.13.0 · macOS 26.2 · Apple M3 · 16 GB RAM'
    })
    expect(
      parse(buildFeedbackMailto({ ...input, includeTechnicalInfo: false }, technical)).body
    ).toBe('Geht nicht')
  })

  it('betitelt eine Frage mit «Frage»', () => {
    const url = buildFeedbackMailto(
      { kind: 'question', text: 'Wie?', includeTechnicalInfo: false },
      technical
    )
    expect(parse(url).subject).toBe('TheraScript Feedback: Frage')
  })
})
