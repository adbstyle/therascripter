import { useEffect } from 'react'
import { useNavigation } from '../navigation/navigation'
import type { Route } from '../navigation/routes'
import type { RecentTouchTarget } from '../../../shared/types/Recent'

/** Was eine Seite in «Zuletzt geöffnet» einträgt; null: nichts. */
function recentTarget(route: Route): RecentTouchTarget | null {
  switch (route.kind) {
    case 'dossier':
      return { kind: 'dossier', id: route.dossierId }
    case 'session':
      return { kind: 'session', id: route.sessionId }
    case 'note':
      return { kind: 'note', id: route.noteId }
    case 'literatureWork':
      return { kind: 'literature', id: route.workId }
    case 'sessions':
    case 'dossiers':
    case 'dossierSearch':
    case 'literature':
    case 'literatureSearch':
      return null
    default: {
      const unknown: never = route
      throw new Error(`Unknown route: ${JSON.stringify(unknown)}`)
    }
  }
}

/**
 * Merkt jedes geöffnete Patientendossier, jede Sitzung, jede Notiz und jedes
 * Werk der Fachliteratur in «Zuletzt geöffnet» (#213). Läuft in der Shell, nicht in der Seitenleiste —
 * auch bei ausgeblendeter Seitenleiste wird gespeichert. Ein Sprung an eine
 * andere Stelle derselben Sitzung (`focus`) zählt nicht als neues Öffnen.
 */
export function useRememberOpenedRoute(): void {
  const { route } = useNavigation()
  const target = recentTarget(route)
  const kind = target?.kind
  const id = target?.id

  useEffect(() => {
    if (!kind || !id) return
    window.api.recent.touch({ kind, id }).catch((error: unknown) => {
      // Nicht kritisch: der Eintrag fehlt dann nur in «Zuletzt geöffnet»
      console.error('[Zuletzt geöffnet] Speichern fehlgeschlagen:', error)
    })
  }, [kind, id])
}
