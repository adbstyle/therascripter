import { useCallback } from 'react'
import { useNavigation } from '../../navigation/navigation'
import { HOME_ROUTE } from '../../navigation/routes'
import SessionsPage from '../../views/SessionsPage'
import ReviewEditor from '../../views/ReviewEditor'
import DossiersPage from '../../views/DossiersPage'
import DossierPage from '../../views/DossierPage'
import DossierSearchPage from '../../views/DossierSearchPage'
import NotePage from '../../views/NotePage'
import LiteraturePage from '../../views/LiteraturePage'
import LiteratureWorkPage from '../../views/LiteratureWorkPage'
import LiteratureSearchPage from '../../views/LiteratureSearchPage'

/** Rendert die Seite der aktuellen Route (Epic #192). */
export default function RouteView(): React.JSX.Element {
  const { route, entryId, navigate, back, consumeFocus, setSessionDossier } = useNavigation()

  // Esc und «Zurück» im Editor: nur wenn der Editor noch die aktuelle Seite
  // ist (das Löschen kann den Eintrag schon entfernt haben), sonst
  // Sitzungsliste, falls der Verlauf zurück nichts hergibt.
  const closeSession = useCallback(
    () => back({ fromEntryId: entryId, fallback: HOME_ROUTE }),
    [back, entryId]
  )
  // Die Fundstelle gilt einmal: bei einer späteren Rückkehr keine zweite Meldung
  const focusConsumed = useCallback(() => consumeFocus(entryId), [consumeFocus, entryId])
  const openDossier = useCallback(
    (dossierId: string) => navigate({ kind: 'dossier', dossierId }),
    [navigate]
  )
  const switchSessionDossier = useCallback(
    (dossierId: string) => setSessionDossier(entryId, dossierId),
    [setSessionDossier, entryId]
  )

  switch (route.kind) {
    case 'sessions':
      return <SessionsPage />
    case 'session':
      return (
        <ReviewEditor
          key={route.sessionId}
          sessionId={route.sessionId}
          dossierId={route.dossierId}
          onDossierChange={switchSessionDossier}
          focus={route.focus}
          onFocusConsumed={focusConsumed}
          onBack={closeSession}
          onOpenDossier={openDossier}
        />
      )
    case 'note':
      return (
        <NotePage
          key={route.noteId}
          noteId={route.noteId}
          focus={route.focus}
          onFocusConsumed={focusConsumed}
          onBack={closeSession}
          onOpenDossier={openDossier}
        />
      )
    case 'dossiers':
      return <DossiersPage />
    case 'dossier':
      return <DossierPage key={route.dossierId} dossierId={route.dossierId} />
    case 'dossierSearch':
      return <DossierSearchPage key={route.dossierId} dossierId={route.dossierId} />
    case 'literature':
      return <LiteraturePage />
    case 'literatureWork':
      return (
        <LiteratureWorkPage
          key={route.workId}
          workId={route.workId}
          focus={route.focus}
          tab={route.tab}
          onFocusConsumed={focusConsumed}
        />
      )
    case 'literatureSearch':
      return (
        <LiteratureSearchPage
          key={route.workId ?? 'library'}
          workId={route.workId}
          fromWorkId={route.fromWorkId}
        />
      )
    default: {
      const unknown: never = route
      throw new Error(`Unknown route: ${JSON.stringify(unknown)}`)
    }
  }
}
