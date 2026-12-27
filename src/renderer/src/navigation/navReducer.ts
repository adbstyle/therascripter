import { HOME_ROUTE, sameRoute, type Route } from './routes'

/**
 * Verlauf der besuchten Seiten (Epic #192, #213 AK 5) als reine Funktion.
 * Lebt nur im Speicher — nach einem Neustart beginnt er leer (#213 OOS 1).
 */

/** Höchstzahl Einträge im Verlauf (zurück + aktuell + vorwärts). */
export const MAX_HISTORY = 50

export interface Entry {
  /** Eindeutig pro Besuch; Schlüssel für Scroll-Position und Seiten-Remount. */
  id: number
  route: Route
  /** Karte, die beim Zurückkehren sichtbar und hervorgehoben sein soll. */
  anchorId?: string
  /**
   * Beim Zurückkehren wieder zu öffnendes Overlay (#209 AK 12): das
   * Suchfenster, aus dem eine Sitzung bzw. ein Dossier geöffnet wurde.
   */
  reopenOverlay?: 'search'
}

export interface NavState {
  back: Entry[]
  current: Entry
  forward: Entry[]
  nextId: number
}

export interface NavigateOptions {
  /** Aktuellen Eintrag ersetzen statt einen neuen anzulegen. */
  replace?: boolean
  /** Wird auf den AKTUELLEN Eintrag geschrieben (Herkunft), bevor gewechselt wird. */
  anchorId?: string
  /**
   * Karte, die auf der ZIELSEITE sichtbar und hervorgehoben werden soll
   * (#213: ein nicht fertiger «Zuletzt»-Eintrag führt zur Sitzungsliste und
   * markiert dort seine Karte). Auf derselben Seite ersetzt das einen neuen
   * Eintrag den aktuellen, damit die Seite den Anker einlöst.
   */
  targetAnchorId?: string
  reopenOverlay?: 'search'
}

export type RouteValidator = (route: Route) => boolean

export type NavAction =
  | { type: 'navigate'; route: Route; options?: NavigateOptions }
  | {
      type: 'back'
      /** Nur ausführen, wenn dieser Eintrag noch der aktuelle ist. */
      fromEntryId?: number
      /** Ziel, wenn kein gültiger Eintrag zurück mehr existiert. */
      fallback?: Route
      isValid?: RouteValidator
    }
  | { type: 'forward'; isValid?: RouteValidator }
  | { type: 'purge'; predicate: (route: Route) => boolean }
  /** Anker eines Eintrags verwerfen, sobald er eingelöst ist (einmal pro Rückkehr). */
  | { type: 'consumeAnchor'; entryId: number }
  /** Wieder zu öffnendes Overlay verwerfen, sobald es geöffnet ist (einmal pro Rückkehr). */
  | { type: 'consumeOverlay'; entryId: number }
  /** Fundstelle einer Sitzung, Notiz bzw. eines Werks verwerfen, sobald sie aufgelöst ist (einmal melden). */
  | { type: 'consumeFocus'; entryId: number }
  /** Sicht der offenen Sitzung auf ein anderes Patientendossier umschalten. */
  | { type: 'setSessionDossier'; entryId: number; dossierId: string }

export function initialNavState(route: Route = HOME_ROUTE): NavState {
  return { back: [], current: { id: 1, route }, forward: [], nextId: 2 }
}

const always: RouteValidator = () => true

export function navReducer(state: NavState, action: NavAction): NavState {
  switch (action.type) {
    case 'navigate':
      return navigate(state, action.route, action.options ?? {})
    case 'back':
      if (action.fromEntryId !== undefined && action.fromEntryId !== state.current.id) {
        return state
      }
      return step(state, 'back', action.isValid ?? always, action.fallback)
    case 'forward':
      return step(state, 'forward', action.isValid ?? always)
    case 'purge':
      return purge(state, action.predicate)
    case 'consumeAnchor': {
      if (state.current.id !== action.entryId || state.current.anchorId === undefined) return state
      const { anchorId: _consumed, ...current } = state.current
      return { ...state, current }
    }
    case 'consumeOverlay': {
      if (state.current.id !== action.entryId || state.current.reopenOverlay === undefined) {
        return state
      }
      const { reopenOverlay: _consumed, ...current } = state.current
      return { ...state, current }
    }
    case 'consumeFocus': {
      const route = state.current.route
      if (
        state.current.id !== action.entryId ||
        (route.kind !== 'session' && route.kind !== 'note' && route.kind !== 'literatureWork') ||
        !(route.focus || (route.kind === 'literatureWork' && route.tab))
      ) {
        return state
      }
      const rest = { ...route }
      delete rest.focus
      if (rest.kind === 'literatureWork') delete rest.tab
      return { ...state, current: { ...state.current, route: rest } }
    }
    case 'setSessionDossier': {
      const route = state.current.route
      if (
        state.current.id !== action.entryId ||
        route.kind !== 'session' ||
        route.dossierId === action.dossierId
      ) {
        return state
      }
      return {
        ...state,
        current: { ...state.current, route: { ...route, dossierId: action.dossierId } }
      }
    }
  }
}

function navigate(state: NavState, route: Route, options: NavigateOptions): NavState {
  const origin: Entry = {
    ...state.current,
    ...(options.anchorId !== undefined ? { anchorId: options.anchorId } : {}),
    ...(options.reopenOverlay !== undefined ? { reopenOverlay: options.reopenOverlay } : {})
  }

  const target = options.targetAnchorId !== undefined ? { anchorId: options.targetAnchorId } : {}

  if (sameRoute(state.current.route, route)) {
    const nextRoute = keepDossierView(state.current.route, route)
    if (options.targetAnchorId !== undefined) {
      // Neue Eintrags-ID → die Seite wird neu aufgebaut und hebt die Karte hervor
      return {
        ...state,
        current: { id: state.nextId, route: nextRoute, ...target },
        nextId: state.nextId + 1
      }
    }
    // Dieselbe Seite: kein neuer Eintrag. Eine andere Stelle (focus) derselben
    // Sitzung übernimmt der aktuelle Eintrag — ohne `reopenOverlay`: es gibt
    // keine Herkunftsseite, zu der das Overlay zurückkehren könnte.
    if (route === state.current.route) return state
    const current: Entry = {
      ...state.current,
      ...(options.anchorId !== undefined ? { anchorId: options.anchorId } : {}),
      route: nextRoute
    }
    // Eine Fundstelle in der gerade offenen Sitzung: das Schliessen führt zum
    // vorherigen Eintrag — dort geht das Overlay wieder auf (#209 AK 12)
    const last = state.back[state.back.length - 1]
    if (options.reopenOverlay !== undefined && last) {
      const back = [...state.back.slice(0, -1), { ...last, reopenOverlay: options.reopenOverlay }]
      return { ...state, back, current }
    }
    return { ...state, current }
  }

  if (options.replace) {
    // Ersetzt die Seite und legt dabei gleiche Nachbarn zusammen — etwa nach
    // dem Löschen eines Dossiers, das aus der Übersicht geöffnet wurde: sonst
    // stünde die Übersicht zweimal hintereinander im Verlauf.
    const current: Entry = { id: state.nextId, route, ...target }
    return {
      back: dropAdjacent(state.back, current),
      current,
      forward: dropLeading(state.forward, current),
      nextId: state.nextId + 1
    }
  }

  // Wer von der Zielseite aus weiternavigiert, kehrt nicht mehr direkt
  // zurück: ältere `reopenOverlay` gelten nicht mehr (sonst ginge das
  // Suchfenster Schritte später unerwartet auf)
  const back = [...state.back.map(withoutOverlay), origin]
  // Begrenzung: die ältesten Einträge fallen weg (aktuell zählt mit)
  const overflow = back.length + 1 - MAX_HISTORY
  return {
    back: overflow > 0 ? back.slice(overflow) : back,
    current: { id: state.nextId, route, ...target },
    forward: [],
    nextId: state.nextId + 1
  }
}

/**
 * Ein Sprung in die bereits offene Sitzung ohne eigene Dossier-Sicht (z. B.
 * ein Treffer aus dem Suchfenster) behält die bisherige.
 */
function keepDossierView(current: Route, next: Route): Route {
  if (current.kind !== 'session' || next.kind !== 'session') return next
  if (current.dossierId === undefined || next.dossierId !== undefined) return next
  return { ...next, dossierId: current.dossierId }
}

function step(
  state: NavState,
  direction: 'back' | 'forward',
  isValid: RouteValidator,
  fallback?: Route
): NavState {
  const from = direction === 'back' ? [...state.back] : [...state.forward]
  // Vorwärts liegt der nächste Eintrag vorne, zurück hinten
  let target: Entry | undefined
  while (from.length > 0) {
    const candidate = direction === 'back' ? from.pop()! : from.shift()!
    if (isValid(candidate.route) && !sameRoute(candidate.route, state.current.route)) {
      target = candidate
      break
    }
  }

  if (!target) {
    if (direction === 'back' && fallback && !sameRoute(fallback, state.current.route)) {
      return {
        back: [],
        current: { id: state.nextId, route: fallback },
        forward: [state.current, ...state.forward],
        nextId: state.nextId + 1
      }
    }
    return state
  }

  if (direction === 'back') {
    return {
      back: from,
      current: target,
      forward: [state.current, ...state.forward],
      nextId: state.nextId
    }
  }
  return {
    back: [...state.back, state.current].map(withoutOverlay),
    current: target,
    forward: from,
    nextId: state.nextId
  }
}

/**
 * Entfernt Einträge zu gelöschten Objekten (#213 PC 3). Zeigt der aktuelle
 * Eintrag auf ein gelöschtes Objekt, wird er ersetzt: ein Dossier oder Werk
 * durch die zugehörige Übersicht, eine Sitzung bzw. Notiz durch den vorherigen
 * Eintrag (sonst die Startseite).
 */
function purge(state: NavState, predicate: (route: Route) => boolean): NavState {
  const keep = (entries: Entry[]): Entry[] => dedupe(entries.filter((e) => !predicate(e.route)))
  let back = keep(state.back)
  const forward = keep(state.forward)

  if (!predicate(state.current.route)) {
    const nextBack = dropAdjacent(back, state.current)
    const nextForward = dropLeading(forward, state.current)
    if (nextBack.length === state.back.length && nextForward.length === state.forward.length) {
      return state
    }
    return { ...state, back: nextBack, forward: nextForward }
  }

  const overview = overviewFor(state.current.route)
  let current: Entry
  let nextId = state.nextId
  if (overview) {
    current = { id: nextId++, route: overview }
  } else if (back.length > 0) {
    current = back[back.length - 1]
    back = back.slice(0, -1)
  } else {
    current = { id: nextId++, route: HOME_ROUTE }
  }
  return {
    back: dropAdjacent(back, current),
    current,
    forward: dropLeading(forward, current),
    nextId
  }
}

/** Übersicht, die eine gelöschte Seite ersetzt; null: zum vorherigen Eintrag zurück. */
function overviewFor(deleted: Route): Route | null {
  switch (deleted.kind) {
    case 'dossier':
    case 'dossierSearch':
      return { kind: 'dossiers' }
    case 'literatureWork':
    case 'literatureSearch':
      return { kind: 'literature' }
    case 'sessions':
    case 'dossiers':
    case 'literature':
    case 'session':
    case 'note':
      return null
    default: {
      const unknown: never = deleted
      throw new Error(`Unknown route: ${JSON.stringify(unknown)}`)
    }
  }
}

/** Nach dem Entfernen können zwei gleiche Seiten nebeneinander stehen. */
function dedupe(entries: Entry[]): Entry[] {
  return entries.filter((e, i) => i === 0 || !sameRoute(entries[i - 1].route, e.route))
}

/** Vorwärts darf nicht mit der aktuellen Seite beginnen — › wäre aktiv, ohne etwas zu tun. */
function dropLeading(forward: Entry[], current: Entry): Entry[] {
  const first = forward[0]
  return first && sameRoute(first.route, current.route) ? forward.slice(1) : forward
}

function dropAdjacent(back: Entry[], current: Entry): Entry[] {
  const last = back[back.length - 1]
  return last && sameRoute(last.route, current.route) ? back.slice(0, -1) : back
}

function withoutOverlay(entry: Entry): Entry {
  if (entry.reopenOverlay === undefined) return entry
  const { reopenOverlay: _dropped, ...rest } = entry
  return rest
}
