import { PageContainer, PageHeader } from '../components/shell/PageHeader'
import { LITERATURE_TITLE } from '../../../shared/literature-config'

/** Suche in der Fachliteratur (#282). Platzhalter, bis die Suche folgt. */
export default function LiteratureSearchPage(): React.JSX.Element {
  return (
    <PageContainer>
      <PageHeader title={LITERATURE_TITLE} />
    </PageContainer>
  )
}
