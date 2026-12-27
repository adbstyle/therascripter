import { useEffect, useRef, useState } from 'react'
import { useToast } from './useToast'
import { registerPendingEditsFlusher } from '../services/pendingEdits'
import { MAX_LITERATURE_YEAR, MIN_LITERATURE_YEAR } from '../../../shared/literature-config'
import type { LiteratureListItem } from '../../../shared/types/Literature'

export const WORK_META_DELAY_MS = 500
export const WORK_YEAR_MESSAGE = 'Bitte als vierstellige Zahl angeben, zum Beispiel 2019.'

type Field = 'author' | 'year'
type Values = Record<Field, string>

/** '' = kein Jahr; undefined = ungültig. */
function parseYear(input: string): number | null | undefined {
  const text = input.trim()
  if (text === '') return null
  const year = /^\d{4}$/.test(text) ? Number(text) : NaN
  return year >= MIN_LITERATURE_YEAR && year <= MAX_LITERATURE_YEAR ? year : undefined
}

export interface WorkMetaAutosave {
  values: Values
  yearError: string | null
  failed: boolean
  change: (field: Field, value: string) => void
  blur: (field: Field) => void
}

/**
 * Autor und Jahr eines Werks mit Autosave (#278 AK 2). Die Eingabe ist die
 * Wahrheit: Antworten überschreiben sie nie. Pro Feld entprellt, höchstens eine
 * Anfrage unterwegs; beim Verlassen und beim Beenden der App wird gespeichert,
 * nach dem Entfernen des Werks nichts mehr.
 */
export function useWorkMetaAutosave(item: LiteratureListItem): WorkMetaAutosave {
  const workId = item.id
  const toast = useToast()
  const initial = (): Values => ({
    author: item.author,
    year: item.year === null ? '' : String(item.year)
  })
  const [values, setValues] = useState<Values>(initial)
  const [yearError, setYearError] = useState<string | null>(null)
  // Pro Feld: das Speichern des einen sagt nichts über das andere
  const [failedFields, setFailedFields] = useState<ReadonlySet<Field>>(new Set())
  const current = useRef(values)
  const saved = useRef<Values>(values)
  const timers = useRef<Partial<Record<Field, ReturnType<typeof setTimeout>>>>({})
  const queue = useRef(Promise.resolve())
  const discarded = useRef(false)

  function markFailed(field: Field, failed: boolean): void {
    setFailedFields((fields) => {
      if (fields.has(field) === failed) return fields
      const next = new Set(fields)
      if (failed) next.add(field)
      else next.delete(field)
      return next
    })
  }

  async function send(field: Field): Promise<void> {
    const input = current.current[field]
    if (discarded.current) return
    if (input === saved.current[field]) {
      markFailed(field, false)
      return
    }
    let patch: { author: string } | { year: number | null }
    if (field === 'year') {
      const year = parseYear(input)
      if (year === undefined) {
        setYearError(WORK_YEAR_MESSAGE)
        return
      }
      patch = { year }
    } else {
      patch = { author: input }
    }
    try {
      await window.api.literature.update(workId, patch)
      saved.current = { ...saved.current, [field]: input }
      markFailed(field, false)
    } catch (error) {
      console.error('[Fachliteratur] Angaben konnten nicht gespeichert werden:', error)
      markFailed(field, true)
      toast.error('Autor und Jahr konnten nicht gespeichert werden.')
    }
  }

  function save(field: Field): Promise<void> {
    clearTimeout(timers.current[field])
    queue.current = queue.current.then(() => send(field))
    return queue.current
  }

  const flush = useRef<() => Promise<void>>(() => Promise.resolve())
  flush.current = async () => {
    void save('author')
    await save('year')
  }

  useEffect(() => {
    // Die Abmeldung erst nach dem letzten Speichern: auch ⌘Q wartet darauf
    const unregister = registerPendingEditsFlusher(() => flush.current())
    const unsubscribe = window.api.literature.onChanged(({ deletedIds }) => {
      if (deletedIds.includes(workId)) discarded.current = true
    })
    return () => {
      unsubscribe()
      void flush.current().finally(unregister)
    }
  }, [workId])

  return {
    values,
    yearError,
    failed: failedFields.size > 0,
    change: (field, value) => {
      current.current = { ...current.current, [field]: value }
      setValues(current.current)
      if (field === 'year' && parseYear(value) !== undefined) setYearError(null)
      clearTimeout(timers.current[field])
      timers.current[field] = setTimeout(() => void save(field), WORK_META_DELAY_MS)
    },
    blur: (field) => void save(field)
  }
}
