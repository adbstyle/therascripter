// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { judge, type CallerReport, type ProcessIdentity } from '../judge'

const DESKTOP = 'com.anthropic.claudefordesktop'
const CODE = 'com.anthropic.claude-code'

function proc(overrides: Partial<ProcessIdentity> = {}): ProcessIdentity {
  return {
    pid: 100,
    ppid: 50,
    path: '/pfad',
    identifier: 'com.anthropic.helper',
    team: 'Q6L2SF6YDW',
    cdhash: '',
    valid: true,
    anthropic: true,
    ...overrides
  }
}

const HELPER = { identifier: 'therascript-mcp', cdhash: 'abc', team: '', anthropic: false }
const self = proc({ pid: 900, ppid: 1, ...HELPER })
const peer = proc({ pid: 200, ppid: 100, ...HELPER })
const desktop = proc({ pid: 100, ppid: 1, identifier: DESKTOP })

function report(overrides: Partial<CallerReport> = {}): CallerReport {
  return { self, peer, chain: [desktop], ...overrides }
}

const rejected = (input: unknown): string => {
  const verdict = judge(input)
  expect(verdict.kind).toBe('reject')
  return verdict.kind === 'reject' ? verdict.reason : ''
}

describe('judge — Annahme', () => {
  it('erkennt Claude Desktop als direkten Starter', () => {
    expect(judge(report())).toEqual({ kind: 'client', client: 'claude-desktop' })
  })

  it('lässt von Anthropic signierte Zwischenprozesse zu', () => {
    const helper = proc({ pid: 100, ppid: 60, identifier: 'disclaimer' })
    const root = proc({ pid: 60, ppid: 1, identifier: DESKTOP })
    expect(judge(report({ chain: [helper, root] }))).toEqual({
      kind: 'client',
      client: 'claude-desktop'
    })
  })

  it('der unterste Prozess mit bekannter Kennung bestimmt die KI-Anwendung', () => {
    const code = proc({ pid: 100, ppid: 60, identifier: CODE })
    const app = proc({ pid: 60, ppid: 1, identifier: DESKTOP })
    expect(judge(report({ chain: [code, app] }))).toEqual({
      kind: 'client',
      client: 'claude-code'
    })
  })

  it('was über der KI-Anwendung liegt (Shell, Terminal), zählt nicht', () => {
    const code = proc({ pid: 100, ppid: 60, identifier: CODE })
    const shell = proc({ pid: 60, ppid: 1, identifier: 'com.apple.zsh', anthropic: false })
    expect(judge(report({ chain: [code, shell] }))).toEqual({
      kind: 'client',
      client: 'claude-code'
    })
  })
})

describe('judge — Ablehnung', () => {
  it.each([
    ['nichts', undefined],
    ['null', null],
    ['Zeichenkette', 'ok'],
    ['Fehlerbericht', { error: 'LOCAL_PEERTOKEN: errno 22' }],
    ['Fehler neben sonst gültigen Angaben', { ...report(), error: 'x' }],
    ['leeres Objekt', {}],
    ['ohne Kette', { self, peer }],
    ['valid als Zeichenkette', { ...report(), self: { ...self, valid: 'true' } }],
    ['anthropic fehlt', { ...report(), chain: [{ ...desktop, anthropic: undefined }] }]
  ])('weist ab: %s', (_name, input) => {
    rejected(input)
  })

  it('weist eine zu lange Kette ab', () => {
    const chain = Array.from({ length: 13 }, () => desktop)
    expect(rejected(report({ chain }))).toBe('bad-report')
  })

  it('ohne gültigen eigenen Bericht (ungültig oder ohne cdhash)', () => {
    expect(rejected(report({ self: { ...self, valid: false } }))).toBe('self-invalid')
    expect(rejected(report({ self: { ...self, cdhash: '' } }))).toBe('self-invalid')
    // auch dann nicht «stale», wenn beide denselben leeren cdhash hätten
    expect(rejected(report({ self: { ...self, cdhash: '' }, peer: { ...peer, cdhash: '' } }))).toBe(
      'self-invalid'
    )
  })

  it('leere Kette', () => {
    expect(rejected(report({ chain: [] }))).toBe('no-client')
  })

  it('Shell oder node zwischen Brücke und KI-Anwendung', () => {
    const shell = proc({ pid: 100, ppid: 60, identifier: 'com.apple.zsh', anthropic: false })
    const app = proc({ pid: 60, ppid: 1, identifier: DESKTOP })
    expect(rejected(report({ chain: [shell, app] }))).toBe('untrusted-parent:com.apple.zsh')
  })

  it('gefälschte Kennung ohne gültige Signatur', () => {
    const fake = (overrides: Partial<ProcessIdentity>): CallerReport =>
      report({ chain: [{ ...desktop, ...overrides }] })
    // ad hoc signiert: Kennung frei wählbar, aber nicht von Anthropic
    rejected(fake({ anthropic: false, team: '' }))
    rejected(fake({ valid: false }))
    rejected(fake({ valid: false, anthropic: false }))
  })

  it('Ende der Kette ohne bekannte Kennung', () => {
    expect(rejected(report({ chain: [{ ...desktop, identifier: 'com.anthropic.other' }] }))).toBe(
      'no-client'
    )
    // Gross-/Kleinschreibung und Zusätze zählen
    rejected(report({ chain: [{ ...desktop, identifier: `${DESKTOP}.helper` }] }))
    rejected(report({ chain: [{ ...desktop, identifier: DESKTOP.toUpperCase() }] }))
  })

  it('lückenhafte Kette: ein nicht gemeldeter Prozess dazwischen', () => {
    expect(rejected(report({ chain: [{ ...desktop, pid: 77 }] }))).toBe('chain-broken')
    const helper = proc({ pid: 100, ppid: 60 })
    const app = proc({ pid: 61, ppid: 1, identifier: DESKTOP })
    expect(rejected(report({ chain: [helper, app] }))).toBe('chain-broken')
  })

  it('pid 1 als Elternprozess', () => {
    rejected(report({ peer: { ...peer, ppid: 1 }, chain: [{ ...desktop, pid: 1, ppid: 0 }] }))
  })

  it('die Begründung enthält keine Pfade', () => {
    const shell = proc({ pid: 100, anthropic: false, identifier: 'x', path: '/Users/anna/geheim' })
    expect(rejected(report({ chain: [shell] }))).not.toContain('/Users')
  })
})

describe('judge — veraltete Brücke (stale)', () => {
  it('andere Fassung als die der App', () => {
    expect(judge(report({ peer: { ...peer, cdhash: 'def' } }))).toEqual({ kind: 'stale' })
  })

  it('Gegenseite ungültig, auch bei gleichem cdhash', () => {
    expect(judge(report({ peer: { ...peer, valid: false } }))).toEqual({ kind: 'stale' })
  })

  it('ein fremdes Programm direkt am Socket erfährt nur «stale», auch mit KI-Anwendung darüber', () => {
    const node = { ...peer, identifier: 'node', cdhash: 'f00' }
    expect(judge(report({ peer: node }))).toEqual({ kind: 'stale' })
  })
})
