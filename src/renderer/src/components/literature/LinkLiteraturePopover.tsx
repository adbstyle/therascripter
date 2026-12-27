import { useCallback, useMemo } from 'react'
import { useLiveQuery } from '../../hooks/useLiveQuery'
import { useToast } from '../../hooks/useToast'
import { filterLiterature, prepareLiteratureFilter } from '../../utils/literatureFilter'
import { bylineOf } from '../../utils/literatureFormat'
import { CheckboxPopover } from '../common/CheckboxPopover'
import type { CheckboxPopoverItem } from '../common/CheckboxPopover'
import { useLinkFootnote } from './linkFootnote'
import type { LiteratureLinkTarget, LiteratureListItem } from '../../../../shared/types/Literature'

/** Werke zu einem Patientendossier, einer Sitzung oder einem PDF-Dokument wählen (#279). */
export function LinkLiteraturePopover({
  target,
  targetLabel,
  onClose
}: {
  target: LiteratureLinkTarget
  /** Name bzw. Titel in der gewählten Ansicht. */
  targetLabel: string
  onClose: () => void
}): React.JSX.Element {
  const toast = useToast()
  const footnote = useLinkFootnote()
  const works = useLiveQuery<LiteratureListItem[]>(
    () => window.api.literature.list(),
    [(cb) => window.api.literature.onChanged(() => cb())],
    []
  )

  // Nur direkte Verknüpfungen: über Einträge verknüpfte bleiben unangehakt
  const linkedIds = useMemo(
    () =>
      new Set(
        works.data
          .filter((work) =>
            (target.kind === 'dossier' ? work.dossiers : work.entries).some(
              (ref) => ref.id === target.id
            )
          )
          .map((work) => work.id)
      ),
    [works.data, target.kind, target.id]
  )

  const items = useMemo(
    () =>
      works.data.map((work): CheckboxPopoverItem => {
        const byline = bylineOf(work)
        return {
          id: work.id,
          name: work.title,
          detail: byline || undefined,
          accessibleName: byline ? `${work.title} (${byline})` : work.title
        }
      }),
    [works.data]
  )
  const groups = useMemo(
    () => [
      {
        id: 'works',
        items,
        empty: 'Noch keine Werke. Legen Sie sie unter «Fachliteratur» ab.'
      }
    ],
    [items]
  )

  const prepared = useMemo(() => prepareLiteratureFilter(works.data), [works.data])
  const filter = useCallback(
    (all: CheckboxPopoverItem[], query: string) => {
      const matches = new Set(filterLiterature(prepared, query).map((work) => work.id))
      return all.filter((item) => matches.has(item.id))
    },
    [prepared]
  )

  const titleOf = (id: string): string => works.data.find((work) => work.id === id)?.title ?? ''

  async function toggle(id: string, next: boolean): Promise<boolean> {
    const title = titleOf(id)
    let ok = false
    try {
      const api = window.api.literature
      ok = (next ? await api.link(id, target) : await api.unlink(id, target)).ok
    } catch {
      ok = false
    }
    if (!ok) {
      toast.error(
        next
          ? `«${title}» konnte nicht verknüpft werden.`
          : `Die Verknüpfung mit «${title}» konnte nicht gelöst werden.`
      )
    }
    return ok
  }

  function announce(item: CheckboxPopoverItem, next: boolean, ok: boolean): string {
    if (ok) return next ? `«${item.name}» verknüpft.` : `Verknüpfung mit «${item.name}» gelöst.`
    return next
      ? `«${item.name}» konnte nicht verknüpft werden.`
      : `Verknüpfung mit «${item.name}» konnte nicht gelöst werden.`
  }

  return (
    <CheckboxPopover
      heading={`Fachliteratur für «${targetLabel}» verknüpfen`}
      searchLabel="Werk suchen"
      groups={groups}
      checkedIds={linkedIds}
      loading={works.loading && works.data.length === 0}
      onToggle={toggle}
      announce={announce}
      filter={filter}
      noMatch={(query) => `Kein Werk passt zu «${query}».`}
      footnote={footnote}
      onClose={onClose}
    />
  )
}
