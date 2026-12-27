import { describe, it, expect } from 'vitest'
import { literatureSearchState } from '../literatureSearchState'

const ready = {
  textGen: 1,
  wordCount: 10,
  buildPending: false,
  indexed: true,
  vecDone: true,
  vecModel: 'm' as string | null
}

describe('literatureSearchState', () => {
  it.each([
    ['ready', {}, 'm', 'ready'],
    ['build running', { buildPending: true }, 'm', 'pending'],
    ['first build', { buildPending: true, textGen: 0, indexed: false }, 'm', 'pending'],
    ['failed first build', { textGen: 0, wordCount: 0, indexed: false }, 'm', 'none'],
    ['text without words', { wordCount: 0, vecModel: null }, 'm', 'none'],
    ['index missing', { indexed: false }, null, 'pending'],
    ['vectors missing', { vecDone: false }, 'm', 'pending'],
    ['vectors of another model', { vecModel: 'old' }, 'm', 'pending'],
    ['no model', { vecDone: false, vecModel: null }, null, 'ready']
  ])('%s', (_name, patch, model, expected) => {
    expect(literatureSearchState({ ...ready, ...patch }, model)).toBe(expected)
  })
})
