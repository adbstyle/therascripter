import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, RefObject } from 'react'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { isModalDialogOpen, useNavigation } from '../../navigation/navigation'
import { ICON_BUTTON } from '../common/iconButton'
import { tooltip } from '../tooltip/tooltip'
import {
  buildFindIndex,
  clearPaint,
  findMatches,
  firstMatchFromView,
  indexAtOrAfter,
  paintMatches,
  revealMatch,
  type FindMatch,
  type FindSegment
} from '../../utils/pageFind'

/** Höchstens so oft wird neu indexiert; eine laufende Aufnahme ändert die Seite ständig. */
const REINDEX_MS = 250

/**
 * Trägt die Leiste «Auf der Seite suchen» in der App-Shell (⌘F,
 * `nav:command 'find'`). Sie gehört zu einem Verlaufseintrag und schliesst mit
 * jedem Seitenwechsel.
 */
export function FindHost(): React.JSX.Element | null {
  const { entryId } = useNavigation()
  const [openFor, setOpenFor] = useState<number | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const entryIdRef = useRef(entryId)
  entryIdRef.current = entryId
  // Schon beim Rendern verwerfen: «Zurück» öffnet die Leiste nie wieder
  if (openFor !== null && openFor !== entryId) setOpenFor(null)

  useEffect(
    () =>
      window.api.nav.onCommand((command) => {
        if (command !== 'find' || isModalDialogOpen()) return
        if (inputRef.current) {
          inputRef.current.focus()
          inputRef.current.select()
        } else setOpenFor(entryIdRef.current)
      }),
    []
  )

  const close = useCallback(() => setOpenFor(null), [])
  return openFor === entryId ? <FindBar inputRef={inputRef} onClose={close} /> : null
}

interface Result {
  matches: FindMatch[]
  active: number
}

const NO_RESULT: Result = { matches: [], active: -1 }

function pageRoot(): Element | null {
  return document.querySelector('[data-page-root]')
}

function FindBar({
  inputRef,
  onClose
}: {
  inputRef: RefObject<HTMLInputElement | null>
  onClose: () => void
}): React.JSX.Element {
  // Jedes Öffnen beginnt leer: eine Anfrage kann den Namen eines Patienten
  // enthalten und darf die Leiste nicht überleben (und nie in ein Log)
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<Result>(NO_RESULT)
  // Vor dem ersten Fokus gemerkt, beim ersten Rendern
  const [previousFocus] = useState(() => document.activeElement)
  const barRef = useRef<HTMLDivElement>(null)
  const queryRef = useRef('')
  const resultRef = useRef<Result>(NO_RESULT)
  const indexRef = useRef<FindSegment[]>([])

  const show = useCallback((next: Result) => {
    resultRef.current = next
    setResult(next)
    paintMatches(next.matches, next.active)
  }, [])

  useEffect(() => {
    inputRef.current?.focus()
    const root = pageRoot()
    if (!root) return
    indexRef.current = buildFindIndex(root)
    let timer: ReturnType<typeof setTimeout> | undefined
    const reindex = (): void => {
      timer = undefined
      indexRef.current = buildFindIndex(root)
      const { matches, active: old } = resultRef.current
      const next = findMatches(indexRef.current, queryRef.current)
      let active = matches[old] ? indexAtOrAfter(next, matches[old]) : -1
      if (active < 0) active = Math.min(Math.max(old, 0), next.length - 1)
      show({ matches: next, active })
    }
    // Gedrosselt statt entprellt, sonst käme bei laufender Aufnahme nie etwas an
    const observer = new MutationObserver(() => {
      timer ??= setTimeout(reindex, REINDEX_MS)
    })
    observer.observe(root, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden', 'inert']
    })
    return () => {
      observer.disconnect()
      clearTimeout(timer)
      clearPaint()
    }
  }, [inputRef, show])

  const changeQuery = (value: string): void => {
    setQuery(value)
    queryRef.current = value
    const root = pageRoot()
    const { matches, active: old } = resultRef.current
    const next = findMatches(indexRef.current, value)
    if (!root || next.length === 0) return show({ matches: next, active: -1 })
    let active = matches[old] ? indexAtOrAfter(next, matches[old]) : -1
    if (active < 0) active = firstMatchFromView(next, root)
    show({ matches: next, active })
    revealMatch(next[active], root)
  }

  const step = (delta: 1 | -1): void => {
    const { matches, active } = resultRef.current
    const root = pageRoot()
    if (!root || matches.length === 0) return
    const next = (active + delta + matches.length) % matches.length
    show({ matches, active: next })
    revealMatch(matches[next], root)
  }

  const close = useCallback(() => {
    // Den Fokus nur zurückgeben, wenn er noch in der Leiste ist
    if (
      barRef.current?.contains(document.activeElement) &&
      previousFocus instanceof HTMLElement &&
      previousFocus.isConnected
    ) {
      previousFocus.focus({ preventScroll: true })
    }
    onClose()
  }, [previousFocus, onClose])

  useEffect(() => {
    // Bubble-Phase auf document: vor dem Esc des Editors (window), nach Menüs
    // und Popovern, die die Taste selbst nehmen
    const onKey = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.isComposing) return
      // ProseMirror verbraucht jedes Esc im Text, ohne selbst etwas damit zu tun
      const inEditor = event.target instanceof Element && event.target.closest('.ProseMirror')
      if (event.defaultPrevented && !inEditor) return
      if (isModalDialogOpen() || document.querySelector('[role="menu"]')) return
      event.preventDefault()
      close()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [close])

  const onInputKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault()
    step(event.shiftKey ? -1 : 1)
  }

  const total = result.matches.length
  const searching = query.trim() !== ''
  const position = total > 0 ? result.active + 1 : 0
  // Der Fokus bleibt beim Klicken im Feld
  const keepFocus = (event: React.MouseEvent): void => event.preventDefault()

  return (
    <div
      ref={barRef}
      role="search"
      aria-label="Auf der Seite suchen"
      className="titlebar-no-drag fixed right-3 top-[52px] z-30 flex items-center gap-1 rounded-xl border border-border-strong bg-surface-1 p-1 shadow-lg"
    >
      <div className="relative">
        <input
          ref={inputRef}
          type="text"
          aria-label="Auf der Seite suchen"
          placeholder="Auf der Seite suchen"
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(event) => changeQuery(event.target.value)}
          onKeyDown={onInputKeyDown}
          className="h-8 w-[260px] rounded-md border border-border-strong bg-surface-0 pl-2 pr-20 text-sm font-normal text-text-primary placeholder:text-text-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        />
        {searching && (
          <span
            aria-hidden
            className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs tabular-nums text-text-secondary"
          >
            {position}/{total}
          </span>
        )}
      </div>
      <div role="status" className="sr-only">
        {searching && (total > 0 ? `Treffer ${position} von ${total}` : 'Keine Treffer')}
      </div>
      <button
        type="button"
        aria-label="Vorheriger Treffer"
        {...tooltip('Vorheriger Treffer', '⇧↵')}
        disabled={total === 0}
        onMouseDown={keepFocus}
        onClick={() => step(-1)}
        className={`${ICON_BUTTON} disabled:opacity-50`}
      >
        <ArrowUp className="h-4 w-4" strokeWidth={2} aria-hidden />
      </button>
      <button
        type="button"
        aria-label="Nächster Treffer"
        {...tooltip('Nächster Treffer', '↵')}
        disabled={total === 0}
        onMouseDown={keepFocus}
        onClick={() => step(1)}
        className={`${ICON_BUTTON} disabled:opacity-50`}
      >
        <ArrowDown className="h-4 w-4" strokeWidth={2} aria-hidden />
      </button>
      <button
        type="button"
        aria-label="Suche schliessen"
        {...tooltip('Suche schliessen', 'Esc')}
        onClick={close}
        className={ICON_BUTTON}
      >
        <X className="h-4 w-4" strokeWidth={2} aria-hidden />
      </button>
    </div>
  )
}
