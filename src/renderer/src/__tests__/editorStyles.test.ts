import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { join, relative } from 'path'
import ts from 'typescript'

// TipTap teilt ein injiziertes <style> zwischen allen Editoren und entfernt es
// beim Abbau, auch wenn der nächste Editor nur noch nicht eingehängt ist. Die
// Regeln stehen deshalb statisch in main.css, und jeder Editor schaltet die
// Injektion ab.
const src = join(__dirname, '..', '..', '..')
const TIPTAP = ['@tiptap/core', '@tiptap/react']

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })
}

function disablesInjection(options: ts.Expression | undefined): boolean {
  if (!options || !ts.isObjectLiteralExpression(options)) return false
  return options.properties.some(
    (property) =>
      ts.isPropertyAssignment(property) &&
      property.name.getText() === 'injectCSS' &&
      property.initializer.kind === ts.SyntaxKind.FalseKeyword
  )
}

/** Alle Stellen, die einen Editor erzeugen, und davon die ohne `injectCSS: false`. */
function editorCalls(name: string, source: string): { calls: number; violations: string[] } {
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true)
  const factories = new Set<string>()
  const violations: string[] = []
  let calls = 0
  const report = (node: ts.Node, what: string): void => {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file))
    violations.push(`${name}:${line + 1} ${what}`)
  }

  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    const from = (statement.moduleSpecifier as ts.StringLiteral).text
    const clause = statement.importClause
    if (!TIPTAP.includes(from) || !clause || clause.isTypeOnly) continue
    const bindings = clause.namedBindings
    if (!bindings) continue
    // import * as … entginge der Prüfung unten
    if (ts.isNamespaceImport(bindings)) {
      report(statement, `import * aus ${from}`)
      continue
    }
    for (const element of bindings.elements) {
      if (element.isTypeOnly) continue
      const imported = (element.propertyName ?? element.name).text
      if (imported === 'useEditor' || imported === 'Editor') factories.add(element.name.text)
      if (imported === 'EditorProvider') report(element, 'EditorProvider')
    }
  }

  const visit = (node: ts.Node): void => {
    if (
      (ts.isCallExpression(node) || ts.isNewExpression(node)) &&
      ts.isIdentifier(node.expression) &&
      factories.has(node.expression.text)
    ) {
      calls++
      if (!disablesInjection(node.arguments?.[0])) report(node, 'ohne injectCSS: false')
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return { calls, violations }
}

/** Regeln der obersten Ebene, ohne Kommentare, mit einheitlichem Leerraum. */
function topLevelRules(css: string): string[] {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/'/g, '"')
  const rules: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < code.length; i++) {
    if (code[i] === '{') depth++
    else if (code[i] === '}') depth--
    else if (code[i] !== ';') continue
    if (depth === 0) {
      rules.push(
        code
          .slice(start, i + 1)
          .replace(/\s+/g, ' ')
          .trim()
      )
      start = i + 1
    }
  }
  return rules
}

describe('Grundregeln des Editors', () => {
  it('erzeugt jeden Editor mit injectCSS: false', () => {
    const results = sourceFiles(src).map((path) => ({
      name: relative(src, path),
      ...editorCalls(relative(src, path), readFileSync(path, 'utf-8'))
    }))
    expect(results.flatMap((result) => result.violations)).toEqual([])
    const withEditor = results.filter((result) => result.calls > 0).map((result) => result.name)
    expect(withEditor).toContain('renderer/src/views/ReviewEditor.tsx')
    expect(withEditor).toContain('renderer/src/components/note/NoteEditorField.tsx')
  })

  it('erkennt Editoren ohne die Option, auch unter anderem Namen', () => {
    const source = [
      "import { Editor as Core } from '@tiptap/core'",
      "import { useEditor, EditorProvider } from '@tiptap/react'",
      'useEditor({ extensions: [] })',
      'new Core(config)',
      'new Core({ injectCSS: true })',
      'useEditor({ injectCSS: false })'
    ].join('\n')
    expect(editorCalls('x.tsx', source)).toEqual({
      calls: 4,
      violations: [
        'x.tsx:2 EditorProvider',
        'x.tsx:3 ohne injectCSS: false',
        'x.tsx:4 ohne injectCSS: false',
        'x.tsx:5 ohne injectCSS: false'
      ]
    })
  })

  it('führt in main.css alle Regeln von TipTap ausserhalb jedes @layer', () => {
    const style = readFileSync(
      join(src, '..', 'node_modules', '@tiptap', 'core', 'src', 'style.ts'),
      'utf-8'
    )
    const expected = topLevelRules(style.slice(style.indexOf('`') + 1, style.lastIndexOf('`')))
    const actual = topLevelRules(
      readFileSync(join(src, 'renderer', 'src', 'assets', 'main.css'), 'utf-8')
    )
    expect(expected.length).toBeGreaterThan(10)
    expect(expected.filter((rule) => !actual.includes(rule))).toEqual([])
  })
})
