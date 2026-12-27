import { TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import type { AiClientKey } from '../../../../shared/ai/clients'
import { AI_RESPONSIBILITY } from '../../../../shared/ai/disclosure'
import { AI_REQUEST_TEXTS as T } from './aiTexts'

/** Ein Hinweis im Warnkasten vor oder über den Rechten einer Verbindung. */
export function AiNotice({ heading, text }: { heading: string; text: string }): React.JSX.Element {
  return (
    <div className="space-y-0.5">
      <h5 className="text-xs font-semibold">{heading}</h5>
      <p className="text-sm">{text}</p>
    </div>
  )
}

/**
 * Warnkasten mit den Pflichthinweisen zu Daten, Schreibrecht, Reichweite und Verantwortung.
 * `children`: weitere Hinweise darunter.
 */
export function AiNotices({
  client,
  heading,
  data,
  children
}: {
  client: AiClientKey
  heading: string
  data: string
  children?: ReactNode
}): React.JSX.Element {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-warning-border bg-warning-bg px-4 py-3 text-warning-text">
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" strokeWidth={2} aria-hidden />
      <div className="min-w-0 flex-1 space-y-3">
        <h4 className="text-sm font-semibold">{heading}</h4>
        <AiNotice heading={T.dataHeading} text={data} />
        <AiNotice heading={T.literatureHeading} text={T.literature(client)} />
        <AiNotice heading={T.writeHeading} text={T.write(client)} />
        <AiNotice heading={T.scopeHeading} text={T.scope(client)} />
        {children}
        <AiNotice {...AI_RESPONSIBILITY} />
      </div>
    </div>
  )
}
