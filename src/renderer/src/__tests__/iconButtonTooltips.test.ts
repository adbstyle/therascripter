import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { join, relative } from 'path'
import ts from 'typescript'

// Knöpfe und Links nur mit Symbol zeigen ihren Namen über `tooltip(...)`
// (components/tooltip), nie über das träge native `title`.
const root = join(__dirname, '..')

/** Ausnahmen als «Datei:Elementtext» mit Begründung. */
const EXEMPT: { file: string; contains: string; reason: string }[] = [
  {
    file: 'components/Toggle.tsx',
    contains: 'role="switch"',
    reason: 'Schalter: das title erklärt den Zustand, es benennt kein Symbol'
  }
]

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      return ['__tests__', 'test'].includes(entry.name) ? [] : sourceFiles(path)
    }
    return /\.tsx$/.test(entry.name) && !/\.(test|spec)\.tsx$/.test(entry.name) ? [path] : []
  })
}

type Content = 'none' | 'icons' | 'text'

function combine(parts: Content[]): Content {
  if (parts.includes('text')) return 'text'
  return parts.includes('icons') ? 'icons' : 'none'
}

/** Komponenten, die nur ein Symbol bzw. einen Punkt zeichnen. */
function isIcon(name: string, lucide: Set<string>): boolean {
  return lucide.has(name) || /(^|\.)([Ii]con|\w+Icon|\w+Dot)$/.test(name)
}

function contentOfElement(node: ts.JsxChild, lucide: Set<string>): Content {
  if (ts.isJsxText(node)) return node.text.trim() ? 'text' : 'none'
  if (ts.isJsxExpression(node)) return contentOfExpression(node.expression, lucide)
  if (ts.isJsxFragment(node)) {
    return combine(node.children.map((child) => contentOfElement(child, lucide)))
  }
  const opening = ts.isJsxElement(node) ? node.openingElement : node
  const name = opening.tagName.getText()
  if (isIcon(name, lucide)) return 'icons'
  if (ts.isJsxElement(node)) {
    return combine(node.children.map((child) => contentOfElement(child, lucide)))
  }
  // Leeres HTML-Element (Punkt, Balken) ist Zier; eine eigene Komponente kann Text zeigen
  return /^[a-z]/.test(name) ? 'icons' : 'text'
}

function contentOfExpression(node: ts.Expression | undefined, lucide: Set<string>): Content {
  if (!node || node.kind === ts.SyntaxKind.NullKeyword) return 'none'
  if (ts.isParenthesizedExpression(node)) return contentOfExpression(node.expression, lucide)
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) {
    return contentOfElement(node, lucide)
  }
  if (ts.isConditionalExpression(node)) {
    return combine([node.whenTrue, node.whenFalse].map((n) => contentOfExpression(n, lucide)))
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
  ) {
    return contentOfExpression(node.right, lucide)
  }
  // Alles andere (Variable, Aufruf, Zeichenkette) gilt als Text
  return 'text'
}

function violationsInSource(name: string, source: string): string[] {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const lucide = new Set<string>()
  const found: string[] = []

  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      node.moduleSpecifier.getText(file).includes('lucide-react')
    ) {
      const bindings = node.importClause?.namedBindings
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) lucide.add(element.name.text)
      }
    }
    if (ts.isJsxElement(node) && ['button', 'a'].includes(node.openingElement.tagName.getText())) {
      const content = combine(node.children.map((child) => contentOfElement(child, lucide)))
      const exempt = EXEMPT.some((e) => e.file === name && node.getText().includes(e.contains))
      if (content === 'icons' && !exempt) {
        const attributes = node.openingElement.attributes.properties
        const hasTooltip = attributes.some(
          (a) => ts.isJsxSpreadAttribute(a) && /^tooltip\(/.test(a.expression.getText())
        )
        const hasTitle = attributes.some(
          (a) => ts.isJsxAttribute(a) && a.name.getText() === 'title'
        )
        const line = file.getLineAndCharacterOfPosition(node.getStart()).line + 1
        if (!hasTooltip) found.push(`${name}:${line} ohne tooltip()`)
        if (hasTitle) found.push(`${name}:${line} mit title`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

describe('Knöpfe nur mit Symbol haben einen Tooltip', () => {
  it('spreizt überall tooltip() und setzt kein title', () => {
    const violations = sourceFiles(root).flatMap((path) =>
      violationsInSource(relative(root, path), readFileSync(path, 'utf-8'))
    )
    expect(violations).toEqual([])
  })

  it('erkennt Verstösse mit Zeile und übergeht Knöpfe mit Text', () => {
    const source = [
      "import { X, Mic } from 'lucide-react'",
      'export const a = <button><X aria-hidden /></button>',
      "export const b = <button title='Zu' {...tooltip('Zu')}><X /></button>",
      "export const c = <a {...tooltip('Auf')}>{busy ? <Mic /> : <X />}</a>",
      'export const d = <button><Icon /><span>Speichern</span></button>',
      'export const e = <button><X />{label}</button>',
      'export const f = <button className="absolute inset-0" />',
      'export const g = <button><span><Icon />{dot && <RecordingDot />}</span></button>'
    ].join('\n')
    expect(violationsInSource('x.tsx', source)).toEqual([
      'x.tsx:2 ohne tooltip()',
      'x.tsx:3 mit title',
      'x.tsx:8 ohne tooltip()'
    ])
  })
})
