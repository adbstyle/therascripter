import { useId } from 'react'

/** Gerahmter Kasten einer Modellgruppe: Titel und Erklärung, darunter die Zeilen. */
export function ModelGroupBox({
  title,
  intro,
  children
}: {
  title: string
  intro: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  const titleId = useId()
  return (
    <section
      aria-labelledby={titleId}
      className="shrink-0 overflow-hidden rounded-xl border border-border-strong"
    >
      <div className="bg-surface-2 px-4 py-3">
        <h3 id={titleId} className="text-[15px] font-semibold leading-[22px] text-text-primary">
          {title}
        </h3>
        <p className="mt-0.5 text-sm text-text-secondary">{intro}</p>
      </div>
      {children}
    </section>
  )
}
