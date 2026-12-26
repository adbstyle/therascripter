/** Ein Hinweis im Warnkasten vor oder über den Rechten einer Verbindung. */
export function AiNotice({ heading, text }: { heading: string; text: string }): React.JSX.Element {
  return (
    <div className="space-y-0.5">
      <h4 className="text-xs font-semibold">{heading}</h4>
      <p className="text-sm">{text}</p>
    </div>
  )
}
