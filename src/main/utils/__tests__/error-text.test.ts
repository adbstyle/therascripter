import { describe, it, expect } from 'vitest'
import { createServer } from 'net'
import { get } from 'http'
import { errorText } from '../error-text'

describe('errorText', () => {
  it('nimmt die Meldung, wenn es eine gibt', () => {
    expect(errorText(new Error('HTTP 404'))).toBe('HTTP 404')
  })

  it('löst einen AggregateError ohne Meldung in seine Gründe auf', () => {
    const err = new AggregateError(
      [new Error('connect ECONNREFUSED ::1:443'), new Error('connect ECONNREFUSED 127.0.0.1:443')],
      ''
    )
    expect(errorText(err)).toBe('connect ECONNREFUSED ::1:443 (und 1 weitere)')
  })

  it('fällt auf code und dann auf den Namen zurück', () => {
    expect(errorText(Object.assign(new Error(''), { code: 'EPERM' }))).toBe('EPERM')
    expect(errorText(new TypeError(''))).toBe('TypeError')
  })

  it('ist für Nicht-Fehler nie leer', () => {
    expect(errorText('kaputt')).toBe('kaputt')
    expect(errorText('')).toBe('Unbekannter Fehler')
    expect(errorText(undefined)).toBe('undefined')
  })

  // Der echte Fall: «localhost» löst auf ::1 und 127.0.0.1 auf, auf einem
  // geschlossenen Port scheitern beide — Node meldet einen AggregateError
  // mit leerer message (oder bei nur einer Adresse einen normalen Fehler)
  it('liefert für eine abgelehnte Verbindung nie einen leeren Text', async () => {
    const port = await new Promise<number>((resolve) => {
      const s = createServer()
      s.listen(0, '127.0.0.1', () => {
        const p = (s.address() as { port: number }).port
        s.close(() => resolve(p))
      })
    })
    const err = await new Promise<unknown>((resolve) => {
      get(`http://localhost:${port}/`, () => resolve(null)).on('error', resolve)
    })
    expect(err).toBeInstanceOf(Error)
    expect(errorText(err)).toMatch(/ECONNREFUSED/)
  })
})
