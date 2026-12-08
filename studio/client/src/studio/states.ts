/**
 * The short states the Studio shows where it has no sentence to give: a rule it cannot draw, a
 * value the Kernel writes, something another Domain or another lens says. One place, so a state
 * reads the same wherever it stands.
 *
 * A state is a few plain words and a glyph, and at most a hint: one short sentence a reader
 * opens on hover or focus, only where it helps them act. Each is worded for whoever writes a
 * Domain: no term of the Studio's own machinery, no key, no id. Why the Studio has no sentence
 * stays in the code that decides it.
 */

import type { InstanceReadReason } from '@shared/contracts/schema'

import {
  CircleAlert,
  CircleDashed,
  CircleHelp,
  Clock,
  CloudAlert,
  CloudOff,
  EyeOff,
  File,
  History,
  Layers,
  Lock,
  type LucideIcon,
  ShieldX,
  SquareArrowOutUpRight,
  UserX,
} from 'lucide-react'

import type { Unread } from './rules/catalogue'

import { type LensId, lensName } from './lenses/keys'
import { originShort } from './lenses/structure'
import { counted } from './project/words'

export interface State {
  /** What is seen: a few plain words. */
  readonly label: string
  /** One short plain sentence, read on hover or focus. */
  readonly hint?: string
  readonly glyph: LucideIcon
  /** `warning` where something is wrong that the author can mend; quiet otherwise. */
  readonly tone?: 'warning'
}

/** A Policy key's name: `<origin>:policy.<Name>` → `<Name>`. */
const policyShort = (key: string) =>
  key.includes(':policy.') ? key.slice(key.indexOf(':policy.') + ':policy.'.length) : key

/** What the Studio cannot draw yet, whatever stops it: a rule, what a deletion unlinks. */
export const NOT_SHOWN: State = {
  label: 'Not shown',
  hint: 'Studio can’t show this yet.',
  glyph: EyeOff,
}

/** What stands where a rule has no sentence, by why it has none. */
export function ruleState(unread: Unread): State {
  switch (unread.reason) {
    case 'not-admitted':
      return {
        label: 'Rules unavailable',
        hint: 'Studio couldn’t check this Domain’s schema.',
        glyph: CircleAlert,
        tone: 'warning',
      }
    case 'no-closure':
      return { ...NOT_SHOWN, hint: 'It needs a Domain this one depends on.' }
    case 'refused':
    case 'slug-key':
    case 'not-enumerated':
      return NOT_SHOWN
    case 'missing-policy':
      return {
        label: 'Policy not found',
        ...(unread.subject === undefined
          ? {}
          : { hint: `No Domain declares ${policyShort(unread.subject)}.` }),
        glyph: CircleAlert,
        tone: 'warning',
      }
    case 'at-creation':
      return { label: 'Set at creation only', glyph: Lock }
    case 'set-once':
      return { label: 'Set once', glyph: Lock }
    case 'automatic':
      return { label: 'Set automatically', glyph: Clock }
    case 'unused':
      return { label: 'Not used', glyph: CircleDashed }
    case 'foreign':
      return fromDomain(unread.subject ?? 'another Domain')
    case 'contract':
      return { label: 'Set by each implementation', glyph: Layers }
  }
}

/** What another Domain declares, and says itself: its rules, its definition. */
export const fromDomain = (origin: string): State => ({
  label: `From ${originShort(origin)}`,
  glyph: SquareArrowOutUpRight,
})

/** What one lens has nothing of, said where it is: `Shown in Behavior`. */
export const shownIn = (lens: LensId): State => ({
  label: `Shown in ${lensName(lens).label}`,
  glyph: EyeOff,
})

/** Why what an installed Domain's functions do is unknown, said once and wherever it is missing. */
export const NO_BEHAVIOR_DATA_HINT =
  'This deployment publishes no behavior data: redeploy with a recent SDK to see it.'

/**
 * What an installed Domain does beside its Schema (what it calls, writes and reads, its
 * Integrations), where its deployment does not say: unknown, never nothing.
 */
export const UNKNOWN_ON_INSTANCE: State = {
  label: 'Unknown',
  hint: NO_BEHAVIOR_DATA_HINT,
  glyph: CircleHelp,
}

/** Said once beside an installed Domain whose deployment does not say what its functions do. */
export const BEHAVIOR_UNKNOWN: State = {
  label: 'Behavior unknown',
  hint: NO_BEHAVIOR_DATA_HINT,
  glyph: CircleHelp,
}

/** An installed Domain's Queries, where its deployment does not list them; why, on hover. */
export const unknownQueries = (why: string): State => ({
  label: 'Unknown on the instance',
  hint: why,
  glyph: CircleHelp,
})

/** Why an installed View's pages and what it reaches are unknown. */
const NO_VIEW_CODE = 'This deployment doesn’t publish its Views’ code.'

/** An installed View's pages and what it reaches: its deployment does not say them. */
export const UNKNOWN_VIEW_CODE: State = {
  label: 'Unknown',
  hint: NO_VIEW_CODE,
  glyph: CircleHelp,
}

/** What the identity Live views an instance as may not read. */
export const NO_ACCESS: State = { label: 'No access', glyph: Lock }

/**
 * What stands where a Live Domain would be, by why the instance gave none: the instance's own
 * sentence a hover away.
 */
export function instanceState(reason: InstanceReadReason, instance: string, why: string): State {
  switch (reason) {
    case 'not-installed':
      return { label: `Not installed on ${instance}`, hint: why, glyph: CloudOff }
    case 'no-origin':
      return {
        label: `Unknown on ${instance}`,
        hint: 'Studio can’t read this Domain’s origin, so it can’t find it there.',
        glyph: CircleHelp,
      }
    case 'refused':
      return { label: `Refused by ${instance}`, hint: why, glyph: ShieldX, tone: 'warning' }
    case 'denied':
      return NO_ACCESS
    case 'unreachable':
      return { label: `Can’t reach ${instance}`, hint: why, glyph: CloudAlert, tone: 'warning' }
    case 'unreadable':
      return { label: 'Can’t open what’s installed', hint: why, glyph: CloudAlert, tone: 'warning' }
  }
}

/**
 * An Integration's Provider read from behavior data written before Provider calls were: what its
 * code calls is not known. A Provider may call functions as the caller of its operation, another
 * Domain's too (`IntegrationExecution.invoke`).
 */
export const PROVIDER_CALLS_UNREAD: State = {
  label: 'Calls not read',
  hint: 'Its deployment was built before Provider calls were recorded, so what it calls isn’t known.',
  glyph: CircleHelp,
}

/** Code whose calls the source reading cannot all tell, its reasons a hover away. */
export const someCallsUnknown = (reasons: readonly string[]): State => ({
  label: 'Some calls unknown',
  hint: reasons.join('; '),
  glyph: CircleHelp,
})

/** An Integration whose declaration is not read: its operations are those its users name. */
export const ONLY_IN_USE: State = {
  label: 'Only operations in use',
  hint: 'Its declaration wasn’t found.',
  glyph: CircleDashed,
}

/** What the source reading cannot follow, its reasons a hover away. */
export const cantTell = (reasons: readonly string[]): State => ({
  label: 'Can’t tell everything',
  hint: reasons.join('; '),
  glyph: CircleHelp,
})

/** A View's own definitions: declared in its code, their effects not read. */
export const EFFECTS_NOT_SHOWN: State = { ...NOT_SHOWN, label: 'Effects not shown' }

/** A View whose frontend declares no route the Studio knows, read as one page; why, if known. */
export const onePage = (reasons?: readonly string[]): State => ({
  label: 'One page',
  hint: reasons === undefined ? 'No routes found.' : reasons.join('; '),
  glyph: File,
})

/** Routes whose paths are computed in code: the Studio cannot place them. */
export const routesNotShown = (count: number): State => ({
  label: `${counted(count, 'route')} not shown`,
  hint: count === 1 ? 'Its path is computed in code.' : 'Their paths are computed in code.',
  glyph: EyeOff,
})

/** A dataset extracted under an earlier Schema: it is extracted again once the Schema settles. */
export const EARLIER_SCHEMA: State = {
  label: 'Earlier Schema',
  hint: 'It updates once the Schema settles.',
  glyph: History,
}

/** A dataset with no Node an identity's Class extends. */
export const NO_IDENTITIES: State = {
  label: 'No identities',
  hint: 'Add a Node whose Class extends Identity to act as someone.',
  glyph: UserX,
}

/** An outcome the Studio has found but cannot say why of. */
export const REASON_NOT_SHOWN: State = { label: 'Reason not shown', glyph: EyeOff }
