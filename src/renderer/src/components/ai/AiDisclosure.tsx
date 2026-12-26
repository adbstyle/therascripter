import { AI_DISCLOSURE } from '../../../../shared/ai/disclosure'

/** Die Aussagen zu KI-Anwendungen und Datenschutz, auf Über-Seite und Ersteinrichtung. */
export function AiDisclosure(): React.JSX.Element {
  return (
    <dl className="space-y-2 text-sm text-text-secondary">
      {AI_DISCLOSURE.map(({ heading, text }) => (
        <div key={heading}>
          <dt className="font-medium">{heading}</dt>
          <dd>{text}</dd>
        </div>
      ))}
    </dl>
  )
}
