import { PageContainer, PageHeader } from '../components/shell/PageHeader'
import { LITERATURE_TITLE } from '../../../shared/literature-config'

/** Leseseite eines Werks (#278). Platzhalter, bis der Text angezeigt wird. */
export default function LiteratureWorkPage(): React.JSX.Element {
  return (
    <PageContainer>
      <PageHeader title={LITERATURE_TITLE} />
    </PageContainer>
  )
}
