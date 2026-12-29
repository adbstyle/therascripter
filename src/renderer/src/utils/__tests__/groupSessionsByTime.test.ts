import { groupSessionsByTime } from '../groupSessionsByTime'
import { makeSession } from '../../test/mockApi'

describe('groupSessionsByTime', () => {
  it('returns empty map for empty sessions', () => {
    const result = groupSessionsByTime([])
    expect(result.size).toBe(0)
  })

  it('groups sessions created today into Heute', () => {
    const session = makeSession({ createdAt: new Date().toISOString() })
    const result = groupSessionsByTime([session])

    expect(result.get('Heute')).toHaveLength(1)
  })

  it('groups sessions created yesterday into Gestern', () => {
    const yesterday = new Date()
    yesterday.setDate(yesterday.getDate() - 1)
    yesterday.setHours(12, 0, 0, 0)
    const session = makeSession({ createdAt: yesterday.toISOString() })
    const result = groupSessionsByTime([session])

    expect(result.get('Gestern')).toHaveLength(1)
  })

  it('groups older sessions into Älter', () => {
    const old = new Date()
    old.setDate(old.getDate() - 30)
    const session = makeSession({ createdAt: old.toISOString() })
    const result = groupSessionsByTime([session])

    expect(result.get('Älter')).toHaveLength(1)
  })

  it('groups multiple sessions into correct groups', () => {
    const today = makeSession({ id: '1', createdAt: new Date().toISOString() })
    const yesterday = new Date()
    yesterday.setDate(yesterday.getDate() - 1)
    yesterday.setHours(12, 0, 0, 0)
    const yesterdaySession = makeSession({ id: '2', createdAt: yesterday.toISOString() })

    const result = groupSessionsByTime([today, yesterdaySession])

    expect(result.get('Heute')).toHaveLength(1)
    expect(result.get('Gestern')).toHaveLength(1)
  })

  // Die Seite «Einträge» übergibt das "Heute" aus useStartOfToday, damit Gruppen
  // und Zeitstempel denselben Tag zugrunde legen.
  it('gruppiert relativ zum übergebenen Zeitpunkt', () => {
    const session = makeSession({ createdAt: new Date(2026, 9, 11, 23, 10).toISOString() })

    expect(groupSessionsByTime([session], new Date(2026, 9, 11)).get('Heute')).toHaveLength(1)
    expect(groupSessionsByTime([session], new Date(2026, 9, 12)).get('Gestern')).toHaveLength(1)
  })
})
