import { PageContainer, PageHeader } from '../components/shell/PageHeader'
import { LITERATURE_TITLE } from '../../../shared/literature-config'

/** Übersicht der Fachliteratur (#278). Platzhalter, bis die Liste der Werke folgt. */
export default function LiteraturePage(): React.JSX.Element {
  return (
    <PageContainer>
      <PageHeader title={LITERATURE_TITLE} />
    </PageContainer>
  )
}
