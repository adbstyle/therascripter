import { fireEvent, screen } from '@testing-library/react'

/** Eintrag im Menü «Kopieroptionen» wählen. */
export function chooseCopyOption(name: string): void {
  fireEvent.click(screen.getByRole('button', { name: 'Kopieroptionen' }))
  fireEvent.click(screen.getByRole('menuitem', { name }))
}
