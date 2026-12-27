import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { join, relative } from 'path'
import ts from 'typescript'

// Der Renderer kennt vier Schriftgrössen (text-xs, -sm, -base, -xl) und zwei
// Stärken (font-normal, font-semibold). Der Editor rechnet in main.css mit 16px
// (text-base); Stilangaben zur Schriftgrösse gibt es in Komponenten keine.
const root = join(__dirname, '..')

const FORBIDDEN_CLASSES = [
  /(?<![\w-])text-(lg|[2-9]xl)(?![\w-])/g,
  /(?<![\w-])text-\[(-?[\d.]+(px|rem|em)\]|length:)/g,
  /(?<![\w-])font-(thin|extralight|light|medium|bold|extrabold|black)(?![\w-])/g,
  /(?<![\w-])font-\[\d/g
]

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      return ['__tests__', 'test'].includes(entry.name) ? [] : sourceFiles(path)
    }
    return /\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name) ? [path] : []
  })
}

/** Prüft nur Zeichenketten und Stilangaben, nie Kommentare oder Text im JSX. */
function violationsInSource(name: string, source: string): string[] {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true)
  const found: string[] = []
  const report = (pos: number, what: string): void => {
    found.push(`${name}:${file.getLineAndCharacterOfPosition(pos).line + 1} ${what}`)
  }

  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
      const raw = node.getText(file)
      for (const pattern of FORBIDDEN_CLASSES) {
        for (const match of raw.matchAll(pattern)) {
          report(node.getStart(file) + match.index, match[0])
        }
      }
    }
    if (ts.isPropertyAssignment(node) || ts.isJsxAttribute(node)) {
      const key = node.name.getText(file).replace(/['"]/g, '')
      const value = node.initializer?.getText(file) ?? ''
      if (key === 'fontSize' || key === 'fontWeight') {
        report(node.getStart(file), `${key}: ${value}`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

function violationsInCss(name: string, css: string): string[] {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
  return code.split('\n').flatMap((line, i) =>
    [...line.matchAll(/(?<![\w-])(font-size|font-weight|font)\s*:\s*([^;}]+)/g)]
      .filter(([, property, value]) => {
        // 0 ist keine Grösse: es nimmt nur Leerraum die Breite (.speaker-gap-after)
        if (property === 'font-size') return !['16px', '0'].includes(value.trim())
        if (property === 'font-weight') return !['400', '600'].includes(value.trim())
        return value.trim() !== 'inherit'
      })
      .map(([declaration]) => `${name}:${i + 1} ${declaration.trim()}`)
  )
}

describe('Typografie: vier Grössen, zwei Stärken', () => {
  it('nutzt in Komponenten nur erlaubte Klassen und Stilangaben', () => {
    const violations = sourceFiles(root).flatMap((path) =>
      violationsInSource(relative(root, path), readFileSync(path, 'utf-8'))
    )
    expect(violations).toEqual([])
  })

  it('setzt in main.css nur 16px und die Stärken 400 und 600', () => {
    const css = readFileSync(join(root, 'assets', 'main.css'), 'utf-8')
    expect(violationsInCss('assets/main.css', css)).toEqual([])
  })

  it('erkennt Verstösse mit Zeile und übergeht Kommentare und Text', () => {
    const source = [
      '// text-lg font-bold',
      'export const a = <p className="md:text-lg">font-medium</p>',
      'export const b = `text-sm ${x} text-[13px]`',
      "export const c = { fontSize: '16px' }",
      'export const d = { fontSize: 12 }'
    ].join('\n')
    expect(violationsInSource('x.tsx', source)).toEqual([
      'x.tsx:2 text-lg',
      'x.tsx:3 text-[13px]',
      "x.tsx:4 fontSize: '16px'",
      'x.tsx:5 fontSize: 12'
    ])
    expect(violationsInCss('x.css', '/* font-weight: 500 */\n.a { font-weight: 500; }')).toEqual([
      'x.css:2 font-weight: 500'
    ])
  })
})
