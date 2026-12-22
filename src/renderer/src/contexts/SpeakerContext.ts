import { createContext } from 'react'
import type { SpeakerNames } from '../../../shared/types/Speakers'

/** Bridge between SpeakerLabelView (rendered inside Tiptap) and the Review Editor. */
export interface SpeakerActions {
  names: SpeakerNames
  /** Speakers whose person the app chose, not the user. */
  automaticKeys: readonly string[]
  /** Opens the choice of people for a speaker, next to `anchor`. */
  openPicker: (speakerKey: string, anchor: HTMLElement) => void
}

export const SpeakerContext = createContext<SpeakerActions | null>(null)
