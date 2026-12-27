import type { LiteratureListItem } from '../types/Literature'

/**
 * What removing a work deletes, in the words of the dialog. The line about
 * links is always there, so its presence says nothing about what is linked
 * (#279 OOS 4).
 */
export function literatureDeletionDetails(work: Pick<LiteratureListItem, 'textGen'>): string[] {
  return [
    'Originaldatei',
    ...(work.textGen > 0 ? ['Text des Werks', 'Für die Suche aufbereitete Texte'] : []),
    'Titel, Autor und Jahr',
    'Verknüpfungen'
  ]
}
