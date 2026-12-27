import { useRef, useEffect } from 'react'
import type { KeyboardEvent, FocusEvent } from 'react'
import { registerPendingEditsFlusher } from '../../services/pendingEdits'

interface Props {
  title: string
  /**
   * Issue #203 — set in the Klartext view: shown instead of the editable
   * title, read-only (AK 8). null/undefined: the editable title.
   */
  readOnlyText?: string | null
  fallback: string
  /** Saves the edited title (empty string: cleared). */
  onCommit: (next: string) => Promise<unknown>
  /**
   * Shown again as content when the user clears the field (a note falls back
   * to its first line).
   */
  emptyTitle?: string
  className?: string
}

export function EditableSessionTitle({
  title,
  readOnlyText,
  fallback,
  onCommit,
  emptyTitle,
  className
}: Props): React.JSX.Element {
  // The DOM text content is always the actual title (empty string if user cleared it).
  // The fallback is shown via CSS ::before from data-placeholder, never as real text —
  // this avoids accidentally promoting the fallback string to a real title when the user
  // focuses + blurs an empty field.
  //
  // We deliberately render the h2 with NO React-controlled child. The `title` text is
  // written imperatively via the useEffect below. If we used `{title}` as JSX child,
  // the reconciler would clobber the user's draft any time the parent re-renders with
  // a new `title` prop while the field is focused. Imperative writes give us a single
  // gate (focus check) to decide whether to overwrite.
  const ref = useRef<HTMLHeadingElement | null>(null)
  const originalRef = useRef(title)
  // Zwischenstand, den ein Flush bei fokussiertem Feld gesichert hat
  const flushedRef = useRef<string | null>(null)

  useEffect(() => {
    const el = ref.current
    const focused = el !== null && document.activeElement === el
    const flushed = flushedRef.current
    // Das Echo des eigenen Flushs: das Feld wird gerade bearbeitet, Text,
    // Cursor und Esc-Stand bleiben
    if (
      focused &&
      flushed !== null &&
      (title.trim() === flushed || (!flushed && title === (emptyTitle ?? '')))
    ) {
      return
    }
    const saved = flushed ?? originalRef.current.trim()
    originalRef.current = title
    // Auch mit Fokus nachführen, solange nichts getippt ist: sonst schriebe
    // blosses Verlassen den alten Titel über eine fremde Änderung (#263)
    if (el && (!focused || el.textContent?.trim() === saved)) {
      flushedRef.current = null
      el.textContent = title
    }
    // Nur ein neuer Titel zählt; emptyTitle wird dabei bloss gelesen
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title])

  // First-mount paint: ref is set after the empty render but before useEffect can
  // run synchronously, so populate textContent here too. Without this the h2 shows
  // the CSS placeholder briefly even when title is non-empty.
  const setRef = (el: HTMLHeadingElement | null): void => {
    ref.current = el
    if (el && document.activeElement !== el && el.textContent !== title) {
      el.textContent = title
    }
  }

  const save = (value: string): Promise<void> =>
    onCommit(value).then(
      () => undefined,
      (err: unknown) => {
        console.error('Failed to save title edit', err)
      }
    )

  const commit = (el: HTMLElement): Promise<void> => {
    const next = (el.textContent ?? '').trim()
    const flushed = flushedRef.current
    flushedRef.current = null
    const unchanged = next === (flushed ?? originalRef.current.trim())
    // Esc nach einem Flush auf der abgeleiteten Zeile: sie wird nicht zum Titel
    const restoresDerived =
      flushed !== null && next === emptyTitle && originalRef.current === emptyTitle
    originalRef.current = next
    if (!next && emptyTitle) {
      originalRef.current = emptyTitle
      el.textContent = emptyTitle
    }
    return unchanged ? Promise.resolve() : save(restoresDerived ? '' : next)
  }

  // Beenden der App, KI-Schreibzugriff u. a., während das Feld den Fokus hat:
  // kein Blur, also hier sichern. Nur sichern, Feld und Esc-Stand nicht anfassen
  const flushRef = useRef<() => Promise<void>>(() => Promise.resolve())
  flushRef.current = () => {
    const el = ref.current
    if (!el || document.activeElement !== el) return Promise.resolve()
    const next = (el.textContent ?? '').trim()
    if (next === (flushedRef.current ?? originalRef.current.trim())) return Promise.resolve()
    flushedRef.current = next
    return save(next)
  }
  useEffect(() => registerPendingEditsFlusher(() => flushRef.current()), [])

  const onBlur = (e: FocusEvent<HTMLHeadingElement>): void => {
    // Focused state had `overflow-x: auto` (so the user could edit past the
    // visible width); contentEditable auto-scrolls to keep the caret visible.
    // On blur the CSS reverts to the two-line clamp (= overflow: hidden), but the
    // browser preserves scrollLeft through that transition — without this
    // reset the filled state would render the middle of the title with
    // ellipsis on the right, looking like a rendering bug. Resetting here
    // restores the expected "start of title + …" view.
    e.currentTarget.scrollLeft = 0
    void commit(e.currentTarget)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLHeadingElement>): void => {
    if (e.key === 'Escape') {
      // Nur die Bearbeitung abbrechen — Esc darf nicht bis zum Editor
      // durchdringen, der damit sonst zurück im Verlauf ginge
      e.stopPropagation()
      e.currentTarget.textContent = originalRef.current
      e.currentTarget.blur()
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      e.currentTarget.blur()
    }
  }

  if (readOnlyText != null) {
    const empty = readOnlyText.trim().length === 0
    return (
      <h2
        key="read-only"
        className={`session-title line-clamp-2 min-h-9 break-words rounded-lg border-x border-y-8 border-transparent px-2 leading-5 ${className ?? ''}`}
        title={empty ? undefined : readOnlyText}
      >
        {empty ? <span className="text-text-tertiary">{fallback}</span> : readOnlyText}
      </h2>
    )
  }

  return (
    <h2
      key="editable"
      ref={setRef}
      // Standard inline-edit-title pattern (Linear/Notion/Figma):
      // - Filled (default): looks like a plain bold heading. Wraps to at most
      //   two lines (line-clamp-2, ellipsis after that) so a narrow editor
      //   column does not cut the title after a few words.
      // - The vertical space is a transparent border, not padding: the clamp
      //   clips at the padding box, so a third line would show in padding.
      // - Focused: the clamp is lifted so the user edits the whole title; the
      //   frame (an outline, the border is 8px high) becomes primary.
      // The contentEditable element shows a text caret on hover by
      // default — that is the discoverability hint, no extra hover chrome
      // needed.
      className={`session-title line-clamp-2 min-h-9 break-words rounded-lg border-x border-y-8 border-transparent px-2 leading-5 outline-none transition-colors focus:line-clamp-none focus:outline-1 focus:-outline-offset-1 focus:outline-primary focus:outline-solid ${className ?? ''}`}
      contentEditable
      suppressContentEditableWarning
      onBlur={onBlur}
      onKeyDown={onKeyDown}
      aria-label="Titel bearbeiten"
      data-placeholder={fallback}
    />
  )
}
