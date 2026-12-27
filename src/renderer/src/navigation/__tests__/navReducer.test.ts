import { describe, it, expect } from 'vitest'
import {
  initialNavState,
  MAX_HISTORY,
  navReducer,
  type NavAction,
  type NavState
} from '../navReducer'
import { routeKey, sameRoute, type Route } from '../routes'

const sessions: Route = { kind: 'sessions' }
const session = (id: string): Route => ({ kind: 'session', sessionId: id })
const overview: Route = { kind: 'dossiers' }
const dossier = (id: string): Route => ({ kind: 'dossier', dossierId: id })

function run(state: NavState, ...actions: NavAction[]): NavState {
  return actions.reduce(navReducer, state)
}
const go = (
  route: Route,
  options?: { anchorId?: string; replace?: boolean; targetAnchorId?: string }
): NavAction => ({
  type: 'navigate',
  route,
  options
})
const keys = (entries: { route: Route }[]): string[] => entries.map((e) => routeKey(e.route))

describe('routes', () => {
  it('unterscheidet Seiten, nicht die Stelle in einer Sitzung', () => {
    expect(
      sameRoute(session('a'), { kind: 'session', sessionId: 'a', focus: { kind: 'title' } })
    ).toBe(true)
    expect(sameRoute(session('a'), session('b'))).toBe(false)
    expect(sameRoute(overview, sessions)).toBe(false)
  })
})

describe('navReducer', () => {
  it('startet auf der Sitzungsliste ohne Verlauf', () => {
    const state = initialNavState()
    expect(state.current.route).toEqual(sessions)
    expect(state.back).toEqual([])
    expect(state.forward).toEqual([])
  })

  it('legt beim Navigieren einen Eintrag an und geht zurück und vorwärts', () => {
    let state = run(initialNavState(), go(session('a')), go(overview))
    expect(keys(state.back)).toEqual(['sessions', 'session:a'])

    state = navReducer(state, { type: 'back' })
    expect(state.current.route).toEqual(session('a'))
    expect(keys(state.forward)).toEqual(['dossiers'])

    state = navReducer(state, { type: 'back' })
    expect(state.current.route).toEqual(sessions)

    state = navReducer(state, { type: 'forward' })
    state = navReducer(state, { type: 'forward' })
    expect(state.current.route).toEqual(overview)
    expect(state.forward).toEqual([])
  })

  it('behält beim Zurückgehen die Eintrags-ID (Scroll-Position bleibt zuordenbar)', () => {
    const start = initialNavState()
    const state = run(start, go(session('a')), { type: 'back' })
    expect(state.current.id).toBe(start.current.id)
  })

  it('legt für dieselbe Seite keinen zweiten Eintrag an', () => {
    const state = run(initialNavState(), go(session('a')), go(session('a')))
    expect(keys(state.back)).toEqual(['sessions'])
  })

  it('übernimmt eine andere Stelle derselben Sitzung im aktuellen Eintrag', () => {
    const before = run(initialNavState(), go(session('a')))
    const focused: Route = {
      kind: 'session',
      sessionId: 'a',
      focus: { kind: 'paragraph', index: 3 }
    }
    const after = navReducer(before, go(focused))
    expect(after.current.route).toEqual(focused)
    expect(after.current.id).toBe(before.current.id)
    expect(after.back).toHaveLength(1)
  })

  it('verwirft den Vorwärts-Verlauf bei einer neuen Navigation', () => {
    const state = run(initialNavState(), go(session('a')), { type: 'back' }, go(overview))
    expect(state.forward).toEqual([])
    expect(keys(state.back)).toEqual(['sessions'])
  })

  it(`begrenzt den Verlauf auf ${MAX_HISTORY} Einträge`, () => {
    let state = initialNavState()
    for (let i = 0; i < 80; i++) state = navReducer(state, go(session(`s${i}`)))
    expect(state.back.length + 1).toBe(MAX_HISTORY)
    expect(state.current.route).toEqual(session('s79'))
    expect(state.back[0].route).toEqual(session(`s${80 - MAX_HISTORY}`))
  })

  it('setzt targetAnchorId auf den NEUEN Eintrag (#213: Karte auf der Zielseite markieren)', () => {
    const state = run(initialNavState(dossier('d1')), go(sessions, { targetAnchorId: 's9' }))
    expect(state.current).toMatchObject({ route: sessions, anchorId: 's9' })
    expect(state.back[0].anchorId).toBeUndefined()
  })

  it('baut mit targetAnchorId dieselbe Seite neu auf, ohne zweiten Eintrag', () => {
    const start = run(initialNavState(), go(session('a')), go(sessions))
    const state = run(start, go(sessions, { targetAnchorId: 's9' }))
    expect(state.current.id).not.toBe(start.current.id)
    expect(state.current.anchorId).toBe('s9')
    expect(keys(state.back)).toEqual(keys(start.back))
  })

  it('schreibt anchorId auf den Herkunftseintrag', () => {
    let state = run(initialNavState(), go(session('a'), { anchorId: 'a' }))
    expect(state.current.anchorId).toBeUndefined()
    expect(state.back[0].anchorId).toBe('a')

    state = navReducer(state, { type: 'back' })
    expect(state.current.route).toEqual(sessions)
    expect(state.current.anchorId).toBe('a')
  })

  it('ersetzt mit replace den aktuellen Eintrag', () => {
    const state = run(initialNavState(), go(session('a')), go(overview, { replace: true }))
    expect(keys(state.back)).toEqual(['sessions'])
    expect(state.current.route).toEqual(overview)
  })

  it('tut am Anfang und Ende des Verlaufs nichts', () => {
    const start = initialNavState()
    expect(navReducer(start, { type: 'back' })).toBe(start)
    expect(navReducer(start, { type: 'forward' })).toBe(start)
  })

  it('geht ohne Verlauf zum Fallback zurück', () => {
    const start = initialNavState(session('a'))
    const state = navReducer(start, { type: 'back', fallback: sessions })
    expect(state.current.route).toEqual(sessions)
    expect(keys(state.forward)).toEqual(['session:a'])
  })

  it('geht mit fromEntryId nur zurück, wenn der Eintrag noch aktuell ist', () => {
    const state = run(initialNavState(), go(session('a')))
    const stale = navReducer(state, { type: 'back', fromEntryId: state.current.id - 1 })
    expect(stale).toBe(state)
    const fresh = navReducer(state, { type: 'back', fromEntryId: state.current.id })
    expect(fresh.current.route).toEqual(sessions)
  })

  it('überspringt ungültige Einträge', () => {
    const state = run(initialNavState(), go(session('a')), go(session('b')), go(overview))
    const isValid = (route: Route): boolean => !sameRoute(route, session('b'))
    const back = navReducer(state, { type: 'back', isValid })
    expect(back.current.route).toEqual(session('a'))
    const forward = navReducer(run(back, { type: 'back' }), { type: 'forward', isValid })
    expect(forward.current.route).toEqual(session('a'))
  })

  describe('purge (#213 PC 3)', () => {
    const deleted = (id: string) => (route: Route) =>
      route.kind === 'session' && route.sessionId === id

    it('entfernt gelöschte Sitzungen aus Zurück und Vorwärts', () => {
      let state = run(initialNavState(), go(session('a')), go(overview), go(session('b')))
      state = run(state, { type: 'back' }, { type: 'back' })
      expect(state.current.route).toEqual(session('a'))
      state = navReducer(state, {
        type: 'purge',
        predicate: (r) => deleted('a')(r) || deleted('b')(r)
      })
      expect(keys(state.back)).toEqual([])
      expect(state.current.route).toEqual(sessions)
      expect(keys(state.forward)).toEqual(['dossiers'])
    })

    it('ersetzt eine gelöschte aktuelle Sitzung durch den vorherigen Eintrag', () => {
      let state = run(initialNavState(), go(overview), go(session('a')))
      state = navReducer(state, { type: 'purge', predicate: deleted('a') })
      expect(state.current.route).toEqual(overview)
      expect(keys(state.back)).toEqual(['sessions'])
      expect(state.forward).toEqual([])
    })

    it('ersetzt ein gelöschtes aktuelles Dossier durch die Übersicht', () => {
      let state = run(initialNavState(), go(dossier('d1')))
      state = navReducer(state, {
        type: 'purge',
        predicate: (r) => r.kind === 'dossier' && r.dossierId === 'd1'
      })
      expect(state.current.route).toEqual({ kind: 'dossiers' })
      expect(keys(state.back)).toEqual(['sessions'])
    })

    it('fällt ohne Verlauf auf die Startseite zurück', () => {
      const state = navReducer(initialNavState(session('a')), {
        type: 'purge',
        predicate: deleted('a')
      })
      expect(state.current.route).toEqual(sessions)
    })

    it('fasst nach dem Entfernen gleiche Nachbarn zusammen', () => {
      let state = run(initialNavState(), go(session('a')), go(sessions), go(session('b')))
      state = navReducer(state, { type: 'purge', predicate: deleted('a') })
      expect(keys(state.back)).toEqual(['sessions'])
    })

    it('ändert nichts, wenn nichts betroffen ist', () => {
      const state = run(initialNavState(), go(session('a')))
      expect(navReducer(state, { type: 'purge', predicate: deleted('x') })).toBe(state)
    })
  })

  it('verwirft den Anker eines Eintrags, sobald er eingelöst ist', () => {
    let state = run(initialNavState(), go(session('a'), { anchorId: 'a' }), { type: 'back' })
    expect(state.current.anchorId).toBe('a')
    expect(navReducer(state, { type: 'consumeAnchor', entryId: state.current.id + 99 })).toBe(state)
    state = navReducer(state, { type: 'consumeAnchor', entryId: state.current.id })
    expect(state.current.anchorId).toBeUndefined()
  })

  it('lässt nach purge keinen Vorwärts-Eintrag der aktuellen Seite stehen', () => {
    // Liste → A → (Seitenleiste) Liste → ‹ → A löschen
    let state = run(initialNavState(), go(session('a')), go(sessions), { type: 'back' })
    expect(state.current.route).toEqual(session('a'))
    state = navReducer(state, {
      type: 'purge',
      predicate: (r) => r.kind === 'session' && r.sessionId === 'a'
    })
    expect(state.current.route).toEqual(sessions)
    expect(state.forward).toEqual([])
    expect(state.back).toEqual([])
  })
})

describe('Dossier löschen: Übersicht steht nicht doppelt im Verlauf (Review #219)', () => {
  const dossiers: Route = { kind: 'dossiers' }
  const purgeD1: NavAction = {
    type: 'purge',
    predicate: (route) => route.kind === 'dossier' && route.dossierId === 'd1'
  }
  const start = (): NavState => run(initialNavState(), go(dossiers), go(dossier('d1')))

  it('erst die IPC-Antwort (replace), dann dossiers:changed (purge)', () => {
    const state = run(start(), go(dossiers, { replace: true }), purgeD1)
    expect(keys(state.back)).toEqual(['sessions'])
    expect(routeKey(state.current.route)).toBe('dossiers')
    expect(state.forward).toEqual([])
  })

  it('erst dossiers:changed (purge), dann die IPC-Antwort (replace)', () => {
    const state = run(start(), purgeD1, go(dossiers, { replace: true }))
    expect(keys(state.back)).toEqual(['sessions'])
    expect(routeKey(state.current.route)).toBe('dossiers')
  })

  it('replace legt auch vorwärts gleiche Nachbarn zusammen', () => {
    let state = run(initialNavState(), go(dossiers), go(dossier('d1')), go(dossiers))
    state = navReducer(state, { type: 'back' })
    expect(routeKey(state.current.route)).toBe('dossier:d1')
    state = navReducer(state, go(dossiers, { replace: true }))
    expect(keys(state.back)).toEqual(['sessions'])
    expect(state.forward).toEqual([])
  })
})

describe('Suche (#209 AK 12, #211)', () => {
  const hit: Route = {
    kind: 'session',
    sessionId: 'a',
    focus: { kind: 'hit', paraFrom: 2, paraTo: 3, anchor: 'Angst' }
  }

  it('merkt reopenOverlay auf der Herkunft und verwirft es nach dem Wiederöffnen', () => {
    let state = run(initialNavState(), {
      type: 'navigate',
      route: hit,
      options: { reopenOverlay: 'search' }
    })
    expect(state.current.reopenOverlay).toBeUndefined()
    expect(state.back[0].reopenOverlay).toBe('search')
    state = navReducer(state, { type: 'back' })
    expect(state.current.reopenOverlay).toBe('search')
    expect(navReducer(state, { type: 'consumeOverlay', entryId: state.current.id + 9 })).toBe(state)
    state = navReducer(state, { type: 'consumeOverlay', entryId: state.current.id })
    expect(state.current.reopenOverlay).toBeUndefined()
  })

  it('Fundstelle in der offenen Sitzung: das Overlay geht beim Schliessen dort auf, wohin es führt', () => {
    let state = run(initialNavState(), go(session('a')))
    state = navReducer(state, {
      type: 'navigate',
      route: hit,
      options: { reopenOverlay: 'search' }
    })
    expect(state.current.route).toEqual(hit)
    expect(state.current.reopenOverlay).toBeUndefined()
    expect(keys(state.back)).toEqual(['sessions'])
    state = navReducer(state, { type: 'back' })
    expect(state.current.route).toEqual(sessions)
    expect(state.current.reopenOverlay).toBe('search')
  })

  it('verwirft reopenOverlay, sobald der USER von der Zielseite aus weiternavigiert', () => {
    let state = run(initialNavState(), {
      type: 'navigate',
      route: hit,
      options: { reopenOverlay: 'search' }
    })
    state = run(state, go(overview), { type: 'back' }, { type: 'back' })
    expect(state.current.route).toEqual(sessions)
    expect(state.current.reopenOverlay).toBeUndefined()
  })

  it('verwirft reopenOverlay auch bei › (vorwärts) von der Zielseite aus', () => {
    let state = run(initialNavState(), {
      type: 'navigate',
      route: hit,
      options: { reopenOverlay: 'search' }
    })
    state = run(state, go(overview), { type: 'back' })
    // Zurück auf der Zielseite: vorwärts weiter, dann zweimal zurück
    state = run(state, { type: 'forward' }, { type: 'back' }, { type: 'back' })
    expect(state.current.route).toEqual(sessions)
    expect(state.current.reopenOverlay).toBeUndefined()
  })

  it('verwirft die Fundstelle einer Sitzung, sobald sie aufgelöst ist (einmal melden)', () => {
    let state = run(initialNavState(), go(hit))
    expect(navReducer(state, { type: 'consumeFocus', entryId: state.current.id + 9 })).toBe(state)
    state = navReducer(state, { type: 'consumeFocus', entryId: state.current.id })
    expect(state.current.route).toEqual({ kind: 'session', sessionId: 'a' })
  })

  it('unterscheidet die Dossier-Suche vom Dossier und ersetzt sie nach dem Löschen durch die Übersicht', () => {
    const search: Route = { kind: 'dossierSearch', dossierId: 'd1' }
    expect(sameRoute(search, dossier('d1'))).toBe(false)
    let state = run(initialNavState(), go(dossier('d1')), go(search))
    state = navReducer(state, {
      type: 'purge',
      predicate: (r) => (r.kind === 'dossier' || r.kind === 'dossierSearch') && r.dossierId === 'd1'
    })
    expect(state.current.route).toEqual({ kind: 'dossiers' })
    expect(keys(state.back)).toEqual(['sessions'])
  })
})

describe('Dossier-Sicht einer Sitzung', () => {
  const inView = (id: string, dossierId: string): Route => ({
    kind: 'session',
    sessionId: id,
    dossierId
  })
  const focus = { kind: 'title' } as const

  it('gehört nicht zum Schlüssel der Seite', () => {
    expect(routeKey(inView('a', 'd1'))).toBe(routeKey(session('a')))
    expect(sameRoute(inView('a', 'd1'), inView('a', 'd2'))).toBe(true)
  })

  it('übersteht das Auflösen der Fundstelle', () => {
    const start = run(
      initialNavState(),
      go({ kind: 'session', sessionId: 'a', dossierId: 'd1', focus })
    )
    const state = navReducer(start, { type: 'consumeFocus', entryId: start.current.id })
    expect(state.current.route).toEqual(inView('a', 'd1'))
  })

  it('bleibt bei einem Treffer derselben Sitzung ohne eigene Sicht', () => {
    const start = run(initialNavState(), go(inView('a', 'd1')))
    const state = navReducer(start, go({ kind: 'session', sessionId: 'a', focus }))
    expect(state.current).toEqual({
      id: start.current.id,
      route: { kind: 'session', sessionId: 'a', dossierId: 'd1', focus }
    })
  })

  it('weicht der Sicht, die ein Treffer derselben Sitzung mitbringt', () => {
    const state = run(
      initialNavState(),
      go(inView('a', 'd1')),
      go({ kind: 'session', sessionId: 'a', dossierId: 'd2', focus })
    )
    expect(state.current.route).toEqual({
      kind: 'session',
      sessionId: 'a',
      dossierId: 'd2',
      focus
    })
  })

  it('bleibt, wenn die offene Sitzung mit einer Karte zum Hervorheben neu geöffnet wird', () => {
    const start = run(initialNavState(), go(inView('a', 'd1')))
    const state = navReducer(start, go(session('a'), { targetAnchorId: 'a' }))
    expect(state.current).toEqual({
      id: start.current.id + 1,
      route: inView('a', 'd1'),
      anchorId: 'a'
    })
  })

  it('geht nicht auf eine andere Sitzung über', () => {
    const state = run(initialNavState(), go(inView('a', 'd1')), go(session('b')))
    expect(state.current.route).toEqual(session('b'))
  })

  it('setSessionDossier ändert nur den genannten Eintrag und legt keinen neuen an', () => {
    const start = run(
      initialNavState(),
      go(inView('a', 'd1')),
      go(overview),
      go({ kind: 'session', sessionId: 'a', dossierId: 'd1', focus })
    )
    const state = navReducer(start, {
      type: 'setSessionDossier',
      entryId: start.current.id,
      dossierId: 'd2'
    })
    expect(state).toEqual({
      ...start,
      current: {
        ...start.current,
        route: { kind: 'session', sessionId: 'a', dossierId: 'd2', focus }
      }
    })
  })

  it('setSessionDossier lässt alles stehen, wenn der Eintrag nicht passt', () => {
    const onSession = run(initialNavState(), go(inView('a', 'd1')))
    const { id } = onSession.current
    expect(
      navReducer(onSession, { type: 'setSessionDossier', entryId: id + 9, dossierId: 'd2' })
    ).toBe(onSession)
    expect(navReducer(onSession, { type: 'setSessionDossier', entryId: id, dossierId: 'd1' })).toBe(
      onSession
    )
    const onList = initialNavState()
    expect(
      navReducer(onList, {
        type: 'setSessionDossier',
        entryId: onList.current.id,
        dossierId: 'd2'
      })
    ).toBe(onList)
  })

  it('bleibt nach dem Umschalten über ‹ und › erhalten', () => {
    let state = run(initialNavState(), go(inView('a', 'd1')))
    state = run(
      state,
      { type: 'setSessionDossier', entryId: state.current.id, dossierId: 'd2' },
      { type: 'back' },
      { type: 'forward' }
    )
    expect(state.current.route).toEqual(inView('a', 'd2'))
    state = run(state, go(overview), { type: 'back' })
    expect(state.current.route).toEqual(inView('a', 'd2'))
  })
})

describe('Fachliteratur (#278)', () => {
  const literature: Route = { kind: 'literature' }
  const work = (id: string): Route => ({ kind: 'literatureWork', workId: id })
  const search = (id?: string): Route => ({ kind: 'literatureSearch', workId: id })
  const focus = {
    passage: { gen: 1, part: 0, start: 0, end: 4 },
    marks: [],
    snippet: 'Wort'
  }
  const deletedW1: NavAction = {
    type: 'purge',
    predicate: (route) =>
      (route.kind === 'literatureWork' || route.kind === 'literatureSearch') &&
      route.workId === 'w1'
  }

  it('unterscheidet Werke und Suchbereiche, nicht die Fundstelle', () => {
    expect(routeKey(work('w1'))).toBe('literatureWork:w1')
    expect(routeKey(search())).toBe('literatureSearch')
    expect(routeKey(search('w1'))).toBe('literatureSearch:w1')
    expect(sameRoute(work('w1'), { kind: 'literatureWork', workId: 'w1', focus })).toBe(true)
  })

  it('verwirft die Fundstelle, sobald sie aufgelöst ist', () => {
    const state = run(initialNavState(), go({ kind: 'literatureWork', workId: 'w1', focus }))
    const consumed = navReducer(state, { type: 'consumeFocus', entryId: state.current.id })
    expect(consumed.current.route).toEqual(work('w1'))
  })

  it.each([work('w1'), search('w1')])(
    'ersetzt die Seite eines entfernten Werks durch die Übersicht ($kind)',
    (current) => {
      const state = run(initialNavState(), go(work('w2')), go(work('w1')), go(current), deletedW1)
      expect(state.current.route).toEqual(literature)
      expect(keys(state.back)).toEqual(['sessions', 'literatureWork:w2'])
    }
  )

  it('nimmt ein entferntes Werk aus Zurück und Vorwärts, die Suche über alles bleibt', () => {
    const state = run(
      initialNavState(),
      go(search()),
      go(work('w1')),
      go(literature),
      go(search('w1')),
      { type: 'back' },
      deletedW1
    )
    expect(keys(state.back)).toEqual(['sessions', 'literatureSearch'])
    expect(state.forward).toEqual([])
  })
})
