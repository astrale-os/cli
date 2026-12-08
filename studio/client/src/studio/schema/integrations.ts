/**
 * The Integrations a Domain's runtime declares, as Studio names, marks and selects them: one
 * vocabulary for every surface that lists or draws one, or a call to one (the canvas, the Index,
 * the Inspector).
 *
 * An Integration leads with the Provider its runtime declares — the tool a reader knows it by,
 * `GitHub` — marked by its icon or initials, its contract quieter under or after it: `Git
 * repository` for the key `gitRepository`. One the runtime picks among several Providers when it
 * deploys leads with its contract and says how many (`2 providers`), their marks stacked. Where
 * nothing declares a Provider, it leads with its contract and says `provider unknown`: Studio
 * never guesses one from a key, a file or a folder. A call reads `GitHub · readChanges · Git
 * repository`.
 *
 * What another attempt of an operation may do is one small mark at most: none when every attempt
 * is safe, a key when it takes effect once per key, a warning when it may repeat its effect, and
 * a question where the reading cannot tell.
 *
 * Pure: read from the source overlay's Integrations alone.
 */
import type {
  IntegrationLink,
  IntegrationProviderLink,
  IntegrationReplay,
  StudioSchemaBundle,
} from '@shared/contracts/schema'

import type { MarkedProvider, SceneGlyph, SceneTone } from '../scene/types'

import { acronym, joined } from '../project/words'

const PREFIX = 'integration.'

/** `integration.<key>`: the Studio selection of an Integration. */
export function integrationTarget(key: string): string {
  return `${PREFIX}${key}`
}

export function isIntegrationTarget(target: string): boolean {
  return target.startsWith(PREFIX)
}

/** The key an Integration's selection names. */
function integrationKeyOf(target: string): string {
  return target.slice(PREFIX.length)
}

export function integrationOfTarget(
  bundle: StudioSchemaBundle,
  target: string,
): IntegrationLink | undefined {
  const key = integrationKeyOf(target)
  return bundle.overlay.integrations.find((integration) => integration.key === key)
}

// ── the contract ──

/**
 * The contract an Integration key names, in words: `Git repository` for `gitRepository`,
 * `AI gateway` for `ai-gateway`, `Ledger` for `ledger`. Its words apart, the first capitalised,
 * an acronym in capitals.
 */
export function contractName(key: string): string {
  const words = key
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[\s._-]+/)
    .filter(Boolean)
  if (words.length === 0) return key
  return words
    .map((word, index) => {
      const capitals = acronym(word)
      if (capitals !== undefined) return capitals
      // a word the key already spells in capitals is one: `HTTP`, `S3`
      if (word.length > 1 && word === word.toUpperCase() && /[A-Z]/.test(word)) return word
      const lower = word.toLowerCase()
      return index === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower
    })
    .join(' ')
}

// ── what backs it ──

/** What every surface says where no Provider is known. */
export const PROVIDER_UNKNOWN = 'provider unknown'

/**
 * The hue on the colour wheel the frame of the Providers a Domain's functions reach wears: an
 * orange no other kind beside them wears (the triggers' `TRIGGER_HUE`, the Views' `--schema-view`).
 */
export const PROVIDER_HUE = 45

/**
 * What an Integration runs on, as a surface names it: its one Provider by its declared name; the
 * several the runtime picks among by their count, `2 providers`; or `provider unknown` — `known`
 * false — and why, where nothing tells it.
 */
export interface ProviderWords {
  readonly known: boolean
  readonly name: string
  /** read on hover: who declares it, which it may run on, or why it is not known */
  readonly title: string
  /**
   * every Provider it may run on, in the order the runtime's reading lists them: one, several,
   * or none where it is not known. Their marks stand for it (`ProviderMarks`).
   */
  readonly providers: readonly IntegrationProviderLink[]
}

export function providerOf(integration: IntegrationLink | undefined): ProviderWords {
  const providers = integration?.providers ?? []
  const [only] = providers
  if (providers.length === 1 && only !== undefined)
    return {
      known: true,
      name: only.name,
      providers,
      title:
        only.id !== only.name
          ? `Provided by ${only.name} (${only.id}), as the runtime declares`
          : `Provided by ${only.name}, as the runtime declares`,
    }
  if (providers.length > 1) {
    const active = providers.find((provider) => provider.active)
    const others = providers.filter((provider) => provider !== active).map(({ name }) => name)
    return {
      known: true,
      name: `${providers.length} providers`,
      providers,
      title:
        active === undefined
          ? `${joined(others, 'or')}: the runtime picks one when it deploys`
          : `${active.name}, as deployed. The runtime may pick ${joined(others, 'or')} instead`,
    }
  }
  return {
    known: false,
    name: PROVIDER_UNKNOWN,
    providers,
    title: integration?.providersUnbounded
      ? 'The runtime binds a Provider, but the reading cannot tell which'
      : integration === undefined
        ? 'Its declaration could not be read'
        : 'The runtime declares no Provider for it',
  }
}

/** The marks of the Providers an Integration may run on, nothing more of them. */
export function providerMarks(providers: readonly IntegrationProviderLink[]): MarkedProvider[] {
  return providers.map(({ name, icon, active }) => ({
    name,
    ...(icon === undefined ? {} : { icon }),
    ...(active ? { active } : {}),
  }))
}

// ── its name ──

/**
 * An Integration as every surface names it: by its Provider (`GitHub`), its contract quieter
 * (`Git repository`); by its contract where it may run on several, how many quieter (`2
 * providers`), or where no Provider is known, `provider unknown` quieter. Several Integrations
 * one Provider backs stay apart by their contracts.
 */
export interface IntegrationWords {
  /** what it leads with: its one Provider's name, else its contract */
  readonly title: string
  /** said quieter, under or after it: its contract, else how many Providers, or none known */
  readonly subtitle: string
  readonly contract: string
  readonly provider: ProviderWords
}

export function integrationWords(
  key: string,
  integration: IntegrationLink | undefined,
): IntegrationWords {
  const contract = contractName(key)
  const provider = providerOf(integration)
  return provider.providers.length === 1
    ? { title: provider.name, subtitle: contract, contract, provider }
    : { title: contract, subtitle: provider.name, contract, provider }
}

/**
 * Where an Integration stands among others, by what backs it: one Provider, then several, then
 * none known.
 */
export function providerRank(provider: ProviderWords): number {
  return provider.providers.length === 1 ? 0 : provider.known ? 1 : 2
}

/**
 * A Provider's mark where it declares no icon: the initials of its name, two at most —
 * `GH` for GitHub, `AG` for AI Gateway, `S` for Stripe. A word's capitals inside it start a word
 * of their own; a run of capitals (`AI`) is one.
 */
export function monogram(name: string): string {
  const words = name
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
  return words
    .slice(0, 2)
    .map((word) => [...word][0]!.toUpperCase())
    .join('')
}

// ── what another attempt may do ──

/**
 * What another attempt of an operation may do, as one word: `safe` (nothing more), `keyed`
 * (takes effect once per key), `unsafe` (may repeat its effect), `unknown` (the reading cannot
 * tell). Of several decisions an operation can take, the worst stands for it.
 */
export type RetrySafety = 'safe' | 'keyed' | 'unsafe' | 'unknown'

export function retrySafetyOf(replay: readonly IntegrationReplay[]): RetrySafety {
  if (replay.length === 0) return 'unknown'
  if (replay.includes('unsafe')) return 'unsafe'
  if (replay.includes('keyed')) return 'keyed'
  return 'safe'
}

/** The mark an operation wears for what another attempt may do: none for a safe one. */
interface RetryMark {
  readonly glyph?: SceneGlyph
  /** where no glyph says it: a short word */
  readonly text?: string
  readonly tone: SceneTone
}

export const RETRY_MARKS: Record<RetrySafety, RetryMark | undefined> = {
  safe: undefined,
  keyed: { glyph: 'keyed', tone: 'muted' },
  unsafe: { glyph: 'repeats', tone: 'warning' },
  unknown: { text: '?', tone: 'muted' },
}

/** What another attempt may do, in a word or two beside its mark: none for a safe one. */
export const RETRY_WORDS: Record<RetrySafety, string | undefined> = {
  safe: undefined,
  keyed: 'once per key',
  unsafe: 'may repeat',
  unknown: 'can’t tell',
}

const ATTEMPT: Record<IntegrationReplay, string> = {
  safe: 'does nothing more',
  keyed: 'takes effect once per key',
  unsafe: 'may repeat its effect',
}

/** What another attempt may do, said in full. */
function replayMeaning(replay: readonly IntegrationReplay[]): string | undefined {
  if (replay.length === 0) return undefined
  const attempt = replay.map((kind) => ATTEMPT[kind]).join(' or ')
  const sentence =
    replay.length > 1
      ? `Depending on its input, another attempt ${attempt}.`
      : `Another attempt ${attempt}.`
  return replay.includes('unsafe')
    ? `${sentence} Code that may run more than once, such as a Step, cannot call it.`
    : sentence
}

/** What another attempt may do, on hover: the meaning, or that the reading cannot tell it. */
export function retryTitle(replay: readonly IntegrationReplay[]): string {
  return replayMeaning(replay) ?? 'Whether another attempt repeats it cannot be told.'
}

// ── a call ──

/**
 * A call to an Integration operation as every surface says it: the Integration by its Provider
 * (`integrationWords`), the operation, its contract quieter, and the mark of what another attempt
 * may do.
 */
export interface IntegrationCall extends IntegrationWords {
  /** `integration.<key>`: what it opens */
  readonly target: string
  readonly key: string
  readonly operation: string
  readonly replay: readonly IntegrationReplay[]
  readonly retry: RetrySafety
}

/**
 * The call `reached` names (`<key>.<operation>`, as a handler's facts key it), read against the
 * Integrations declared: the longest key it starts with is the one it reaches.
 */
export function integrationCall(
  integrations: readonly IntegrationLink[],
  reached: string,
): IntegrationCall {
  const integration = integrations
    .filter((each) => reached.startsWith(`${each.key}.`))
    .sort((left, right) => right.key.length - left.key.length)[0]
  const dot = reached.lastIndexOf('.')
  const key = integration?.key ?? (dot > 0 ? reached.slice(0, dot) : reached)
  const operation = reached.slice(key.length + 1)
  const replay = integration?.operations?.find((each) => each.name === operation)?.replay ?? []
  return {
    ...integrationWords(key, integration),
    target: integrationTarget(key),
    key,
    operation,
    replay,
    retry: retrySafetyOf(replay),
  }
}

/**
 * A call in words, on one line: `GitHub · readChanges · Git repository`; where it may run on
 * several, `Mail · send · 2 providers`; where no Provider is known, `Git repository · readChanges ·
 * provider unknown`.
 */
export function callWords(call: Pick<IntegrationCall, 'title' | 'operation' | 'subtitle'>) {
  return `${call.title} · ${call.operation} · ${call.subtitle}`
}
