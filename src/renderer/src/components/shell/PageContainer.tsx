import type { ReactNode } from 'react'
import { useScrollRestoration } from '../../navigation/useScrollRestoration'
import { NestedPageScroll } from './PageScroll'

/** Zentrierter Inhaltsbereich einer Seite (max. 860 px, wie im Prototyp). */
export function PageContainer({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <div className="mx-auto flex w-full max-w-[860px] flex-1 flex-col gap-4 p-6">{children}</div>
  )
}

/**
 * Der scrollende Teil einer Seite unter ihrer `PageBar`. `restoreWhen`: die Seite
 * stellt ihre Position her, sobald das wahr ist — der Hook muss innerhalb dieses
 * Bereichs laufen, sonst träfe er den Container der Shell.
 */
export function PageBody({
  restoreWhen,
  children
}: {
  restoreWhen?: boolean
  children: ReactNode
}): React.JSX.Element {
  return (
    <NestedPageScroll className="flex flex-1 flex-col">
      {restoreWhen !== undefined && <RestoreScroll ready={restoreWhen} />}
      {children}
    </NestedPageScroll>
  )
}

function RestoreScroll({ ready }: { ready: boolean }): null {
  useScrollRestoration(ready)
  return null
}
