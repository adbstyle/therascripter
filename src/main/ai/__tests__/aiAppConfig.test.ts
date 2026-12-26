// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync
} from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import {
  aiConfigFile,
  readAiAppState,
  removeFromAiApp,
  removeFromAllAiApps,
  setUpAiApp
} from '../aiAppConfig'

const COMMAND = '/Applications/Therascript.app/Contents/Resources/mcp/therascript-mcp'
const OTHER = '/Users/anna/Downloads/Therascript.app/Contents/Resources/mcp/therascript-mcp'
const UNREADABLE = { ok: false, reason: 'unreadable' }

describe('aiAppConfig', () => {
  let home: string
  let desktop: string
  let code: string

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'ai-config-'))
    desktop = aiConfigFile('claude-desktop', home)
    code = aiConfigFile('claude-code', home)
    mkdirSync(dirname(desktop), { recursive: true })
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    rmSync(home, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  const read = (file: string): string => readFileSync(file, 'utf-8')
  const json = (file: string): Record<string, unknown> => JSON.parse(read(file))

  describe('Vorhandensein', () => {
    it('Claude Desktop: nur mit seinem Ordner', () => {
      rmSync(dirname(desktop), { recursive: true })
      expect(readAiAppState('claude-desktop', home, COMMAND)).toBe('absent')
      expect(setUpAiApp('claude-desktop', home, COMMAND)).toEqual({
        ok: false,
        reason: 'app-absent'
      })
      expect(existsSync(desktop)).toBe(false)
    })

    it('Claude Code: an ~/.claude.json oder ~/.claude erkannt', () => {
      expect(readAiAppState('claude-code', home, COMMAND)).toBe('absent')
      expect(setUpAiApp('claude-code', home, COMMAND)).toEqual({ ok: false, reason: 'app-absent' })
      mkdirSync(join(home, '.claude'))
      expect(readAiAppState('claude-code', home, COMMAND)).toBe('not-set-up')
      rmSync(join(home, '.claude'), { recursive: true })
      writeFileSync(code, '{}')
      expect(readAiAppState('claude-code', home, COMMAND)).toBe('not-set-up')
    })
  })

  describe('Einrichten', () => {
    it('legt eine fehlende Datei nur für den Besitzer an', () => {
      expect(setUpAiApp('claude-desktop', home, COMMAND)).toEqual({ ok: true })
      expect(read(desktop)).toBe(
        `{\n  "mcpServers": {\n    "therascript": {\n      "command": "${COMMAND}",\n      "args": []\n    }\n  }\n}\n`
      )
      expect(statSync(desktop).mode & 0o777).toBe(0o600)
      expect(readAiAppState('claude-desktop', home, COMMAND)).toBe('set-up')
    })

    it('Claude Code bekommt zusätzlich den Typ', () => {
      mkdirSync(join(home, '.claude'))
      setUpAiApp('claude-code', home, COMMAND)
      expect(json(code)).toEqual({
        mcpServers: { therascript: { type: 'stdio', command: COMMAND, args: [] } }
      })
    })

    it.each([
      ['4 Leerzeichen', '    ', '\n', '\n'],
      ['Tab', '\t', '\n', ''],
      ['CRLF', '  ', '\r\n', '\r\n']
    ])('behält Format und Reihenfolge: %s', (_name, indent, eol, end) => {
      const before = {
        zuletzt: 'Zürich «x» 😀',
        mcpServers: { andere: { command: '/bin/x', args: ['a'], env: { K: 'v' } } },
        a: [1, -2.5, true, null, 'mit\nUmbruch', {}]
      }
      writeFileSync(desktop, JSON.stringify(before, null, indent).replaceAll('\n', eol) + end)
      expect(setUpAiApp('claude-desktop', home, COMMAND)).toEqual({ ok: true })
      const expected = {
        ...before,
        mcpServers: { ...before.mcpServers, therascript: { command: COMMAND, args: [] } }
      }
      expect(read(desktop)).toBe(JSON.stringify(expected, null, indent).replaceAll('\n', eol) + end)
      expect(Object.keys(json(desktop))).toEqual(['zuletzt', 'mcpServers', 'a'])
    })

    it('einzeilige Datei bleibt einzeilig', () => {
      writeFileSync(desktop, '{"a":1}')
      setUpAiApp('claude-desktop', home, COMMAND)
      expect(read(desktop)).toBe(
        `{"a":1,"mcpServers":{"therascript":{"command":"${COMMAND}","args":[]}}}`
      )
    })

    it('behält eine BOM', () => {
      writeFileSync(desktop, '\uFEFF{\n  "a": 1\n}\n')
      expect(setUpAiApp('claude-desktop', home, COMMAND)).toEqual({ ok: true })
      expect([...readFileSync(desktop).subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
      expect(JSON.parse(read(desktop).slice(1)).a).toBe(1)
    })

    it('behält den Dateimodus', () => {
      writeFileSync(desktop, '{}')
      chmodSync(desktop, 0o640)
      setUpAiApp('claude-desktop', home, COMMAND)
      expect(statSync(desktop).mode & 0o777).toBe(0o640)
    })

    it('akzeptiert andere Schreibweisen derselben Zeichenkette', () => {
      writeFileSync(desktop, '{"a":"\\u00e4\\/"}')
      expect(setUpAiApp('claude-desktop', home, COMMAND)).toEqual({ ok: true })
      expect(json(desktop).a).toBe('ä/')
    })

    it('kommt mit langen Texten voller Maskierungen zurecht', () => {
      // ~/.claude.json enthält eingefügte Texte beliebiger Länge
      const history = ['x\n"\\'.repeat(1_000_000), '\\', '"', '\\"']
      writeFileSync(desktop, JSON.stringify({ history }))
      expect(setUpAiApp('claude-desktop', home, COMMAND)).toEqual({ ok: true })
      expect(json(desktop).history).toEqual(history)
    })

    it('folgt einem symbolischen Link und ersetzt sein Ziel', () => {
      const target = join(home, 'dotfiles', 'claude.json')
      mkdirSync(dirname(target))
      writeFileSync(target, '{"a":1}')
      symlinkSync(target, code)
      expect(setUpAiApp('claude-code', home, COMMAND)).toEqual({ ok: true })
      expect(lstatSync(code).isSymbolicLink()).toBe(true)
      expect(json(target)).toHaveProperty('mcpServers.therascript')
      expect(readdirSync(dirname(target))).toEqual(['claude.json'])
    })

    it('rührt einen Link ins Leere nicht an', () => {
      symlinkSync(join(home, 'fehlt'), desktop)
      expect(readAiAppState('claude-desktop', home, COMMAND)).toBe('unreadable')
      expect(setUpAiApp('claude-desktop', home, COMMAND)).toEqual(UNREADABLE)
      expect(lstatSync(desktop).isSymbolicLink()).toBe(true)
      expect(existsSync(join(home, 'fehlt'))).toBe(false)
    })

    it.each([
      ['leer', ''],
      ['kein JSON', '{"a":'],
      ['Kommentar', '{\n // x\n "a": 1\n}'],
      ['Array', '[]'],
      ['Zahl', '1'],
      ['null', 'null'],
      ['grosse Ganzzahl', '{"id": 12345678901234567890}'],
      ['zu genaue Dezimalzahl', '{"x": 0.1000000000000000000001}'],
      ['andere Zahlschreibweise', '{"x": 1.0}'],
      ['negative Null', '{"x": -0}'],
      ['doppelter Schlüssel', '{"a": 1, "a": 2}'],
      ['doppelter Schlüssel tief', '{"p": {"mcpServers": {}, "mcpServers": {"x": {}}}}'],
      ['doppelter Schlüssel mit gleichem Wert', '{"a": 1, "a": 1}'],
      ['umsortierte Zahlenschlüssel', '{"2": 1, "1": 2}'],
      ['mcpServers ist keine Liste von Servern', '{"mcpServers": []}'],
      ['mcpServers ist null-artig falsch', '{"mcpServers": "x"}']
    ])('schreibt nie: %s', (_name, content) => {
      writeFileSync(desktop, content)
      expect(setUpAiApp('claude-desktop', home, COMMAND)).toEqual(UNREADABLE)
      expect(readAiAppState('claude-desktop', home, COMMAND)).toBe('unreadable')
      expect(read(desktop)).toBe(content)
      expect(readdirSync(dirname(desktop))).toEqual(['claude_desktop_config.json'])
    })

    it('schreibt nie bei ungültigem UTF-8', () => {
      const bytes = Buffer.from([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d])
      writeFileSync(desktop, bytes)
      expect(setUpAiApp('claude-desktop', home, COMMAND)).toEqual(UNREADABLE)
      expect(readFileSync(desktop).equals(bytes)).toBe(true)
    })

    it('ein Ordner statt der Datei ist unlesbar', () => {
      mkdirSync(desktop)
      expect(setUpAiApp('claude-desktop', home, COMMAND)).toEqual(UNREADABLE)
    })

    it('ersetzt den Eintrag einer anderen Kopie an seiner Stelle', () => {
      writeFileSync(
        desktop,
        JSON.stringify({ mcpServers: { therascript: { command: OTHER }, b: {} } })
      )
      expect(readAiAppState('claude-desktop', home, COMMAND)).toBe('other-copy')
      setUpAiApp('claude-desktop', home, COMMAND)
      expect(readAiAppState('claude-desktop', home, COMMAND)).toBe('set-up')
      expect(Object.keys(json(desktop).mcpServers as object)).toEqual(['therascript', 'b'])
    })

    it('liest die Änderung der KI-Anwendung neu, die dazwischenkam', () => {
      writeFileSync(desktop, '{"a":1}')
      let calls = 0
      const result = setUpAiApp('claude-desktop', home, COMMAND, {
        beforeCommit: () => {
          if (calls++ === 0) writeFileSync(desktop, '{"a":2,"neu":true}')
        }
      })
      expect(result).toEqual({ ok: true })
      expect(calls).toBe(2)
      expect(json(desktop)).toMatchObject({ a: 2, neu: true })
      expect(json(desktop)).toHaveProperty('mcpServers.therascript')
    })

    it('bemerkt auch eine Datei, die erst dazwischen entsteht', () => {
      let calls = 0
      setUpAiApp('claude-desktop', home, COMMAND, {
        beforeCommit: () => {
          if (calls++ === 0) writeFileSync(desktop, '{"neu":true}')
        }
      })
      expect(json(desktop)).toMatchObject({ neu: true })
    })

    it('gibt nach drei Versuchen auf und lässt keine Zwischendatei liegen', () => {
      writeFileSync(desktop, '{"n":0}')
      let n = 0
      const result = setUpAiApp('claude-desktop', home, COMMAND, {
        beforeCommit: () => writeFileSync(desktop, `{"n":${++n}}`)
      })
      expect(result).toEqual({ ok: false, reason: 'write-failed' })
      expect(n).toBe(3)
      expect(read(desktop)).toBe('{"n":3}')
      expect(readdirSync(dirname(desktop))).toEqual(['claude_desktop_config.json'])
    })

    it('meldet einen Schreibfehler und lässt die Datei stehen', () => {
      writeFileSync(desktop, '{}')
      const result = setUpAiApp('claude-desktop', home, COMMAND, {
        beforeCommit: () => {
          throw Object.assign(new Error('voll'), { code: 'ENOSPC' })
        }
      })
      expect(result).toEqual({ ok: false, reason: 'write-failed' })
      expect(read(desktop)).toBe('{}')
      expect(readdirSync(dirname(desktop))).toEqual(['claude_desktop_config.json'])
    })
  })

  // Claude Code schreibt seine Datei nur unter `<Datei>.lock`
  describe('Sperre von Claude Code', () => {
    beforeEach(() => {
      writeFileSync(code, '{"a":1}')
    })

    it('hält sie beim Schreiben und gibt sie wieder frei', () => {
      let held = false
      const beforeCommit = (): void => {
        held = existsSync(`${code}.lock`)
      }
      expect(setUpAiApp('claude-code', home, COMMAND, { beforeCommit })).toEqual({ ok: true })
      expect(held).toBe(true)
      expect(existsSync(`${code}.lock`)).toBe(false)
    })

    it('schreibt nicht, solange eine andere sie hält', () => {
      mkdirSync(`${code}.lock`)
      expect(setUpAiApp('claude-code', home, COMMAND)).toEqual({
        ok: false,
        reason: 'write-failed'
      })
      expect(read(code)).toBe('{"a":1}')
      // die fremde Sperre bleibt
      expect(existsSync(`${code}.lock`)).toBe(true)
    })

    it('räumt eine verwaiste Sperre weg', () => {
      mkdirSync(`${code}.lock`)
      const old = new Date(Date.now() - 60_000)
      utimesSync(`${code}.lock`, old, old)
      expect(setUpAiApp('claude-code', home, COMMAND)).toEqual({ ok: true })
      expect(existsSync(`${code}.lock`)).toBe(false)
    })
  })

  describe('ältere Datei ~/.claude/.config.json', () => {
    let legacy: string

    beforeEach(() => {
      legacy = join(home, '.claude', '.config.json')
      mkdirSync(dirname(legacy))
      writeFileSync(code, '{"a":1}')
    })

    it('ist massgebend, wenn sie nicht leer ist', () => {
      writeFileSync(legacy, '{"b":2}')
      expect(setUpAiApp('claude-code', home, COMMAND)).toEqual({ ok: true })
      expect(json(legacy)).toHaveProperty('mcpServers.therascript')
      expect(read(code)).toBe('{"a":1}')
      expect(readAiAppState('claude-code', home, COMMAND)).toBe('set-up')
    })

    it('zählt leer nicht', () => {
      writeFileSync(legacy, '')
      expect(setUpAiApp('claude-code', home, COMMAND)).toEqual({ ok: true })
      expect(json(code)).toHaveProperty('mcpServers.therascript')
      expect(removeFromAiApp('claude-code', home)).toEqual({ ok: true })
      expect(read(legacy)).toBe('')
    })

    it('wird beim Entfernen zusammen mit ~/.claude.json bereinigt', () => {
      setUpAiApp('claude-code', home, COMMAND)
      writeFileSync(legacy, '{"mcpServers":{"therascript":{}}}')
      expect(removeFromAiApp('claude-code', home)).toEqual({ ok: true })
      expect(json(legacy)).toEqual({ mcpServers: {} })
      expect(json(code)).toEqual({ a: 1, mcpServers: {} })
    })
  })

  describe('liegengebliebene Zwischendateien', () => {
    const uuid = '0b9d2c1e-4a5f-4c6d-8e7a-1f2b3c4d5e6f'

    it.each([
      ['Einrichten', () => setUpAiApp('claude-desktop', home, COMMAND)],
      ['Deinstallation', () => removeFromAllAiApps(home)]
    ])('verschwinden: %s', (_name, action) => {
      writeFileSync(desktop, '{}')
      writeFileSync(`${desktop}.therascript-${uuid}`, '{"geheim":1}')
      writeFileSync(`${desktop}.therascript-notiz`, 'fremd')
      action()
      expect(readdirSync(dirname(desktop)).sort()).toEqual([
        'claude_desktop_config.json',
        'claude_desktop_config.json.therascript-notiz'
      ])
    })
  })

  describe('Entfernen', () => {
    it('entfernt nur den eigenen Eintrag', () => {
      writeFileSync(desktop, '{\n    "x": 1,\n    "mcpServers": {\n        "b": {}\n    }\n}\n')
      const before = read(desktop)
      setUpAiApp('claude-desktop', home, COMMAND)
      expect(removeFromAiApp('claude-desktop', home)).toEqual({ ok: true })
      expect(read(desktop)).toBe(before)
      expect(readAiAppState('claude-desktop', home, COMMAND)).toBe('not-set-up')
    })

    it('ohne Eintrag oder Datei: Erfolg, ohne zu schreiben', () => {
      expect(removeFromAiApp('claude-desktop', home)).toEqual({ ok: true })
      expect(existsSync(desktop)).toBe(false)
      // auch bei einer Datei, die sich nicht verlustfrei neu schreiben liesse
      const content = '{"id": 12345678901234567890}'
      writeFileSync(desktop, content)
      expect(removeFromAiApp('claude-desktop', home)).toEqual({ ok: true })
      expect(read(desktop)).toBe(content)
    })

    it('schreibt auch beim Entfernen nie verlustbehaftet', () => {
      const content = '{"id": 12345678901234567890, "mcpServers": {"therascript": {}}}'
      writeFileSync(desktop, content)
      expect(removeFromAiApp('claude-desktop', home)).toEqual(UNREADABLE)
      expect(read(desktop)).toBe(content)
    })

    it('kaputte Datei: unlesbar', () => {
      writeFileSync(desktop, 'kaputt')
      expect(removeFromAiApp('claude-desktop', home)).toEqual(UNREADABLE)
    })

    it('aus allen KI-Anwendungen, mit denen, die misslingen', () => {
      mkdirSync(join(home, '.claude'))
      setUpAiApp('claude-code', home, COMMAND)
      writeFileSync(desktop, 'kaputt')
      expect(removeFromAllAiApps(home)).toEqual(['claude-desktop'])
      expect(json(code)).toEqual({ mcpServers: {} })
    })
  })
})
