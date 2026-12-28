import { render, screen } from '@testing-library/react'
import { Info } from 'lucide-react'
import { ItemHeader } from '../ItemHeader'
import { SecondaryTabs } from '../../editor/SecondaryTabs'

describe('ItemHeader', () => {
  it('ist ohne Umbruch so hoch wie die Tabs daneben, beide samt Linie', () => {
    render(
      <>
        <ItemHeader title="Titel" actions={<button>Aktion</button>} meta="Datum" />
        <SecondaryTabs
          tabs={[{ id: 'a', label: 'Alpha', icon: Info }]}
          activeId="a"
          onChange={vi.fn()}
          ariaLabel="Tabs"
          idPrefix="t"
        />
      </>
    )
    const header = screen.getByText('Titel').closest('header')!
    for (const row of [header, screen.getByRole('tablist')]) {
      expect(row).toHaveClass('h-11', 'border-b')
    }
    expect(header).not.toHaveClass('flex-wrap')
  })
})
