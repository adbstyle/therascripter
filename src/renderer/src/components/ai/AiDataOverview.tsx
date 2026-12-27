import { AI_DATA, AI_DATA_TEXTS as T } from '../../../../shared/ai/inventory'

/** Nachschlagen, welche Angaben die KI-Anwendung lesen und ändern kann (#267). */
export function AiDataOverview(): React.JSX.Element {
  return (
    <section aria-labelledby="ai-data-heading" className="space-y-3">
      <h3 id="ai-data-heading" className="text-sm font-semibold text-text-primary">
        {T.heading}
      </h3>
      <p className="text-sm text-text-secondary">{T.intro}</p>
      {AI_DATA.map(({ area, condition, items }) => (
        <table key={area} className="w-full table-fixed text-left text-sm">
          <caption className="pb-1 text-left font-semibold text-text-primary">
            {area}
            {condition && (
              <span className="block pt-1 font-normal text-text-secondary">{condition}</span>
            )}
          </caption>
          <thead>
            <tr className="border-b border-border text-xs text-text-secondary">
              <th scope="col" className="w-1/2 py-1 pr-3 font-semibold">
                {T.columns.data}
              </th>
              <th scope="col" className="w-1/4 py-1 pr-3 font-semibold">
                {T.columns.read}
              </th>
              <th scope="col" className="w-1/4 py-1 font-semibold">
                {T.columns.write}
              </th>
            </tr>
          </thead>
          <tbody className="text-text-secondary">
            {items.map((item) => (
              <tr key={item.data} className="border-b border-border align-top">
                <th scope="row" className="py-1.5 pr-3 font-normal text-text-primary">
                  {item.data}
                </th>
                <td className="py-1.5 pr-3">{item.read ?? T.never}</td>
                <td className="py-1.5">{item.write ?? T.never}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
      <p className="text-sm text-text-secondary">{T.other}</p>
      <p className="text-sm text-text-secondary">{T.log}</p>
    </section>
  )
}
