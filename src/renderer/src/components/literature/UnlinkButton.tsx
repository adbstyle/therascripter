import type { RefObject } from 'react'
import { Unlink } from 'lucide-react'
import { tooltip } from '../tooltip/tooltip'

/**
 * «Verknüpfung lösen» einer Zeile. Ohne Rückfrage (nichts geht verloren); der
 * Fokus wandert zur nächsten Zeile, sonst zu «Verknüpfen».
 */
export function UnlinkButton({
  name,
  listRef,
  fallbackRef,
  onUnlink
}: {
  name: string
  listRef: RefObject<HTMLElement | null>
  fallbackRef: RefObject<HTMLButtonElement | null>
  /** false = gescheitert. */
  onUnlink: () => Promise<boolean>
}): React.JSX.Element {
  return (
    <button
      type="button"
      data-unlink=""
      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-text-tertiary transition-colors hover:bg-surface-2 hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      aria-label={`Verknüpfung mit «${name}» lösen`}
      {...tooltip('Verknüpfung lösen')}
      onClick={async (event) => {
        const buttons = Array.from(
          listRef.current?.querySelectorAll<HTMLElement>('button[data-unlink]') ?? []
        )
        const next = buttons[buttons.indexOf(event.currentTarget) + 1]
        if (!(await onUnlink())) return
        if (next?.isConnected) next.focus()
        else fallbackRef.current?.focus()
      }}
    >
      <Unlink className="h-4 w-4" strokeWidth={1.75} aria-hidden />
    </button>
  )
}
