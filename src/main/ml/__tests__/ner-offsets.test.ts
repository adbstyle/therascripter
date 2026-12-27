import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const sidecarDir = join(__dirname, '..', '..', '..', '..', 'python_sidecar')

// flair bekommt den Text ohne unsichtbare Zeichen; die Stellen gehen in UTF-16 zurück.
const PROGRAM = `
import json, sys
sys.path.insert(0, sys.argv[1])
from ner_service import detection_text, entity_position
text = json.loads(sys.argv[2])
shown = detection_text(text)
start = shown.index('Bea')
print(json.dumps([shown, entity_position(text, 'Bea', start, start + 3)]))
`

describe('ner_service: Fundstellen', () => {
  it('bleiben trotz entfernter Zeichen und Emoji an ihrer Stelle', () => {
    const text = '\u2714\ufe0f\u200b\u200c\ufeff\u2028\u2029 \u{1F600} Anruf an B\u00ade\u200ba'
    const [shown, hit] = JSON.parse(
      execFileSync('python3', ['-B', '-c', PROGRAM, sidecarDir, JSON.stringify(text)]).toString()
    )
    expect(shown).toBe('\u2714   \u{1F600} Anruf an Bea')
    expect(hit).toEqual({ text: 'Bea', charStart: text.indexOf('B'), charEnd: text.length })
  })
})
