import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import type { ChangeEventHandler, ReactEventHandler } from 'react'
import type { NoteMark } from '../../utils/noteFocus'

/**
 * Gleiche Schriftmasse und gleicher Platz für den Scrollbalken in Feld und
 * Ebene, sonst bricht die Ebene anders um und die Markierung verrutscht.
 */
const METRICS = 'rounded-lg border p-4 text-sm leading-relaxed [scrollbar-gutter:stable]'

interface NoteTextareaProps {
  value: string
  mark: NoteMark | null
  onChange: ChangeEventHandler<HTMLTextAreaElement>
  onSelect: ReactEventHandler<HTMLTextAreaElement>
  onBlur: () => void
}

/**
 * Textfeld einer Notiz. Eine Fundstelle der Suche liegt als deckungsgleiche
 * Ebene hinter dem Text; sie wird nicht ausgewählt, sonst löschte sie der
 * nächste Tastendruck. Der Cursor steht davor.
 */
export const NoteTextarea = forwardRef<HTMLTextAreaElement, NoteTextareaProps>(
  function NoteTextarea({ value, mark, onChange, onSelect, onBlur }, ref) {
    const textRef = useRef<HTMLTextAreaElement>(null)
    const layerRef = useRef<HTMLDivElement>(null)
    const markRef = useRef<HTMLElement>(null)
    useImperativeHandle(ref, () => textRef.current!)

    useLayoutEffect(() => {
      const field = textRef.current
      const found = markRef.current
      if (!mark || !field || !found) return
      field.focus({ preventScroll: true })
      field.setSelectionRange(mark.start, mark.start)
      field.scrollTop = Math.max(0, found.offsetTop - field.clientHeight / 3)
      if (layerRef.current) layerRef.current.scrollTop = field.scrollTop
      found.scrollIntoView?.({ block: 'nearest' })
    }, [mark])

    return (
      <div className="relative flex w-full flex-1 flex-col rounded-lg bg-surface-0">
        {mark && (
          <div
            ref={layerRef}
            aria-hidden="true"
            data-testid="note-highlight"
            className={`${METRICS} pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words border-transparent text-transparent`}
          >
            {value.slice(0, mark.start)}
            <mark ref={markRef} className="rounded-sm bg-primary-light text-transparent">
              {value.slice(mark.start, mark.end)}
            </mark>
            {value.slice(mark.end)}
          </div>
        )}
        <textarea
          ref={textRef}
          aria-label="Text der Notiz"
          placeholder="Schreiben Sie hier Ihre Notiz …"
          value={value}
          onChange={onChange}
          onSelect={onSelect}
          onBlur={onBlur}
          onScroll={(e) => {
            if (layerRef.current) layerRef.current.scrollTop = e.currentTarget.scrollTop
          }}
          className={`${METRICS} relative min-h-[50vh] w-full flex-1 resize-none border-border-strong bg-transparent text-text-primary placeholder:text-text-tertiary focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30`}
        />
      </div>
    )
  }
)
