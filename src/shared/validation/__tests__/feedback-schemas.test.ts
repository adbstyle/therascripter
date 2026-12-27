import { describe, it, expect } from 'vitest'
import { FeedbackComposeSchema } from '../feedback-schemas'

const valid = { kind: 'problem', text: 'Text', includeTechnicalInfo: true }

describe('FeedbackComposeSchema', () => {
  it('nimmt 1 bis 1500 Zeichen und schneidet Leerraum ab', () => {
    expect(FeedbackComposeSchema.parse({ ...valid, text: '  a  ' }).text).toBe('a')
    expect(FeedbackComposeSchema.safeParse({ ...valid, text: 'a'.repeat(1500) }).success).toBe(true)
    expect(FeedbackComposeSchema.safeParse({ ...valid, text: 'a'.repeat(1501) }).success).toBe(
      false
    )
    expect(FeedbackComposeSchema.safeParse({ ...valid, text: ' \n ' }).success).toBe(false)
  })

  it('lehnt unbekannte Arten und zusätzliche Felder ab', () => {
    expect(FeedbackComposeSchema.safeParse({ ...valid, kind: 'lob' }).success).toBe(false)
    expect(FeedbackComposeSchema.safeParse({ ...valid, to: 'a@example.com' }).success).toBe(false)
    expect(FeedbackComposeSchema.safeParse({ kind: 'idea', text: 'x' }).success).toBe(false)
  })
})
