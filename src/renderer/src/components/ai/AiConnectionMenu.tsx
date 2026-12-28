import { MoreHorizontal } from 'lucide-react'
import { useMenu } from '../common/useMenu'
import { settingsIconButton } from '../settings/settingsStyles'
import { AI_CONNECTION_TEXTS as T } from './aiTexts'
import { tooltip } from '../tooltip/tooltip'

const ITEM =
  'flex w-full items-center rounded-md px-3 py-2 text-left text-sm focus-visible:outline-none'

/** «…»-Menü einer Verbindung: umbenennen und löschen. */
export function AiConnectionMenu({
  name,
  onRename,
  onDelete
}: {
  name: string
  onRename: () => void
  onDelete: () => void
}): React.JSX.Element {
  const { open, rootRef, triggerRef, toggle, choose, onKeyDown } = useMenu()

  const label = T.moreActions(name)
  return (
    <div ref={rootRef} className="relative" onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        {...tooltip('Weitere Aktionen')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        className={settingsIconButton}
      >
        <MoreHorizontal className="h-4 w-4" strokeWidth={2} aria-hidden />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={label}
          className="absolute right-0 top-full z-30 mt-1 w-40 rounded-lg border border-border bg-surface-0 p-1 shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            aria-label={T.actionLabel(T.rename, name)}
            onClick={() => choose(onRename)}
            className={`${ITEM} text-text-primary hover:bg-surface-2 focus-visible:bg-surface-2`}
          >
            {T.rename}
          </button>
          <button
            type="button"
            role="menuitem"
            aria-label={T.actionLabel(T.delete, name)}
            onClick={() => choose(onDelete)}
            className={`${ITEM} text-error-text hover:bg-error-bg focus-visible:bg-error-bg`}
          >
            {T.delete}
          </button>
        </div>
      )}
    </div>
  )
}
