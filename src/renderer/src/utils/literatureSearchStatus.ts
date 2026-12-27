import { pluralize } from './dossierFormat'
import type { LiteratureSearchResults } from '../../../shared/types/Search'

/** Status line of a search in the Fachliteratur; empty while only the search by meaning can still find something. */
export function literatureStatusLine(
  literature: LiteratureSearchResults,
  { semanticPending, singleWork }: { semanticPending: boolean; singleWork: boolean }
): string {
  const counts = literature.works.map((w) => w.hits.filter((h) => h.field === 'body').length)
  const passages = counts.reduce((sum, n) => sum + n, 0)
  if (passages > 0) {
    const text = pluralize(passages, 'Textstelle', 'Textstellen')
    if (singleWork) return text
    const works = counts.filter((n) => n > 0).length
    return `${text} in ${works.toLocaleString('de-CH')} ${works === 1 ? 'Werk' : 'Werken'}`
  }
  if (literature.works.length > 0) {
    return `${pluralize(literature.works.length, 'Werk', 'Werke')} nach Titel oder Autor gefunden`
  }
  if (semanticPending) return ''
  return literature.coverage.pending > 0
    ? 'Bisher keine Textstelle gefunden.'
    : 'Keine Textstelle gefunden.'
}
