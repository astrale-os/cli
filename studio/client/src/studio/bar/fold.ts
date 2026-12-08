/**
 * How the top bar folds as it narrows. The header is the `bar` container, so each tier reads the
 * bar's own width, net of the window controls a host draws at its start. A word gives way to its
 * glyph before a name is cut, and a glyph keeps its word as its accessible name and tooltip:
 *
 * 1. the Domain tabs not in use show their chip alone;
 * 2. Live's word, the instance's name, Submit to agent's word and the Project's branch give way;
 * 3. the tab in use shows its chip alone;
 * 4. at the narrowest, the tabs fold into the one in use, which lists them all;
 * 5. at the very narrowest of a full bar, the folder crumb gives way (Home still opens the Project).
 *
 * The bar holds more while Live is on (the instance, Connected) and while Submit to agent sits in
 * it (the panel docked at a side and closed): the tiers of the tabs come sooner as it fills. The
 * breadcrumb takes what is left and cuts the folder's name first, then the Domain's.
 *
 * Tailwind reads each class name whole from the source: every tier is written out in full.
 */

/** What else the bar holds beside the tabs: Live's instance and word, Submit to agent. */
export type Crowding = 'spare' | 'crowded' | 'packed'

export function crowding(live: boolean, agent: boolean): Crowding {
  return live && agent ? 'packed' : live || agent ? 'crowded' : 'spare'
}

/** 1. The tabs not in use: their chip alone. */
export const OTHER_TAB_WORD = '@max-[1376px]/bar:sr-only'
export const OTHER_TAB_PAD = '@max-[1376px]/bar:pr-1'

/** 2. Live's own word: `Connected`, the longer, gives way sooner than `Live`. */
export const LIVE_WORD = {
  off: '@max-[800px]/bar:sr-only',
  on: '@max-[1100px]/bar:sr-only',
} as const
export const LIVE_PAD = {
  off: '@max-[800px]/bar:pr-1.5',
  on: '@max-[1100px]/bar:pr-1.5',
} as const

/** 2. The instance Live reads: its name narrows, then gives way to its glyph. */
export const INSTANCE_NAME = '@max-[1100px]/bar:max-w-24 @max-[900px]/bar:sr-only'

/** 2. Submit to agent: its glyph and the count of threads it sends. */
export const AGENT_WORD = '@max-[1000px]/bar:sr-only'

/** 2. The Project's branch: the word its state is said in gives way to its glyph … */
export const BRANCH_STATE_WORD = '@max-[1000px]/bar:sr-only'
export const BRANCH_STATE_GLYPH = 'hidden @max-[1000px]/bar:inline-block'
/** … then its name, to the branch's glyph. */
export const BRANCH_NAME = '@max-[800px]/bar:sr-only'

/** 3. The tab in use: its chip alone. */
export const TAB_IN_USE_WORD: Record<Crowding, string> = {
  spare: '@max-[760px]/bar:sr-only',
  crowded: '@max-[900px]/bar:sr-only',
  packed: '@max-[1000px]/bar:sr-only',
}
export const TAB_IN_USE_PAD: Record<Crowding, string> = {
  spare: '@max-[760px]/bar:pr-1',
  crowded: '@max-[900px]/bar:pr-1',
  packed: '@max-[1000px]/bar:pr-1',
}

/** 4. Every tab on the bar, until they fold into the one in use … */
export const TAB_STRIP: Record<Crowding, string> = {
  spare: '@max-[700px]/bar:hidden',
  crowded: '@max-[760px]/bar:hidden',
  packed: '@max-[820px]/bar:hidden',
}
/** … which then lists them all. */
export const TAB_MENU: Record<Crowding, string> = {
  spare: 'hidden @max-[700px]/bar:inline-flex',
  crowded: 'hidden @max-[760px]/bar:inline-flex',
  packed: 'hidden @max-[820px]/bar:inline-flex',
}
/** 4. The rules between the actions go with the tabs. */
export const ACTIONS_RULE: Record<Crowding, string> = {
  spare: '@max-[700px]/bar:hidden',
  crowded: '@max-[760px]/bar:hidden',
  packed: '@max-[820px]/bar:hidden',
}

/** 5. At the very narrowest of a full bar, the folder crumb gives way. */
export const FOLDER_CRUMB: Record<Crowding, string> = {
  spare: '',
  crowded: '',
  packed: '@max-[600px]/bar:hidden',
}
