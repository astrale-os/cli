/**
 * The questions the canvas answers about a Domain's Schema, as the lens switch names them; an
 * instance's data is read through tabs of its own (`data/tabs.ts`). Kept
 * apart from the projectors so the top bar and the Studio's store can name a lens without
 * loading one.
 */

import { isStudioLens, STUDIO_LENSES, type StudioLens } from '@shared/contracts/address'

export const LENS_KEYS = STUDIO_LENSES

/** A lens the switch names. */
export type LensId = StudioLens

/** A lens that reads a Class, a function or a rule: the ones a selection is carried between. */
export type LensKey = Exclude<LensId, 'views'>

export interface LensName {
  id: LensId
  label: string
  /** the question it answers */
  question: string
  /** its keyboard shortcut */
  shortcut: string
}

export const LENS_NAMES: readonly LensName[] = [
  { id: 'structure', label: 'Structure', question: 'What exists', shortcut: '1' },
  { id: 'behavior', label: 'Behavior', question: 'What happens', shortcut: '2' },
  {
    id: 'rules',
    label: 'Rules',
    question: 'What is allowed and what constraints hold',
    shortcut: '3',
  },
  { id: 'views', label: 'Views', question: 'What people see', shortcut: '4' },
]

export const lensName = (id: LensId): LensName => LENS_NAMES.find((lens) => lens.id === id)!

export const isLensId = isStudioLens
