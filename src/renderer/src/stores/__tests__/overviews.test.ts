import {
  _resetOverviewsForTests,
  clearNarrowing,
  consumeReveal,
  dossiersViewStore,
  entriesViewStore,
  literatureViewStore,
  purgeDeletedDossiersFromOverviews,
  requestReveal,
  resetEntriesFilters,
  resetLiteratureFilters,
  revealStore,
  updateView
} from '../overviews'

beforeEach(() => _resetOverviewsForTests())

const narrowEntries = (): void =>
  updateView(entriesViewStore, {
    query: 'x',
    kind: 'pdf',
    dossiers: ['a', 'b'],
    period: 'week',
    stands: ['error'],
    sort: 'title'
  })

describe('stores/overviews', () => {
  it('beginnt mit den neuesten Einträgen zuerst (PC 2)', () => {
    expect(entriesViewStore.get().sort).toBe('newest')
    expect(dossiersViewStore.get().sort).toBe('recent')
  })

  it('setzt nur die Filter zurück (AK 10)', () => {
    narrowEntries()
    resetEntriesFilters()
    expect(entriesViewStore.get()).toEqual({
      query: 'x',
      kind: 'pdf',
      dossiers: [],
      period: null,
      stands: [],
      sort: 'title'
    })
    updateView(literatureViewStore, { query: 'y', dossiers: ['a'], stands: ['done'] })
    resetLiteratureFilters()
    expect(literatureViewStore.get()).toMatchObject({ query: 'y', dossiers: [], stands: [] })
  })

  it('hebt die ganze Eingrenzung auf und behält die Sortierung', () => {
    narrowEntries()
    clearNarrowing('entries')
    expect(entriesViewStore.get()).toEqual({
      query: '',
      kind: 'all',
      dossiers: [],
      period: null,
      stands: [],
      sort: 'title'
    })
  })

  it('entfernt gelöschte Patientendossiers aus den Filtern', () => {
    narrowEntries()
    updateView(literatureViewStore, { dossiers: ['b'] })
    purgeDeletedDossiersFromOverviews(['b'])
    expect(entriesViewStore.get().dossiers).toEqual(['a'])
    expect(literatureViewStore.get().dossiers).toEqual([])
  })

  it('löst einen Wunsch nur für das verlangte Objekt ein', () => {
    requestReveal('entries', 'neu')
    consumeReveal('entries', 'alt')
    expect(revealStore.get().entries).toEqual(['neu'])
    consumeReveal('entries', 'neu')
    expect(revealStore.get().entries).toBeNull()
  })

  it('merkt mehrere Objekte vor und behält nur die noch offenen', () => {
    requestReveal('entries', ['a', 'b', 'c'])
    consumeReveal('entries', ['a', 'weg'])
    expect(revealStore.get().entries).toEqual(['b', 'c'])
    consumeReveal('entries', ['b', 'c'])
    expect(revealStore.get().entries).toBeNull()
  })
})
