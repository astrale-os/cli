/**
 * The environment a Domain's Runtime declares, as Studio says it: the keys each Provider, and the
 * Domain's own code, need of every Environment, by name, never a value; and how one Environment
 * stands for each. One vocabulary for the canvas, the Integration panel and the Domain panel.
 *
 * A Runtime that declares none is `not declared`: quiet, never an error, and never read as if
 * nothing were needed. What cannot be read is `unknown`, and why, in plain words.
 *
 * Pure.
 */
import type { DomainEnvironment, EnvironmentNameLink } from '@shared/contracts/schema'
import type { EnvironmentNameState, EnvironmentSettings } from '@shared/contracts/versions'

/** What one user of the environment needs: its names, or why they are not known. */
export type EnvironmentNeeds =
  | { readonly status: 'declared'; readonly names: readonly EnvironmentNameLink[] }
  | { readonly status: 'undeclared' }
  | { readonly status: 'unknown'; readonly reason: string }

/**
 * What one user needs: the Provider of the Integration `integration` names, or the Domain's own
 * code (`null`); none when the environment was not read.
 */
export function needsOf(
  environment: DomainEnvironment | undefined,
  integration: string | null,
): EnvironmentNeeds | undefined {
  if (environment === undefined || environment.status !== 'declared') return environment
  return {
    status: 'declared',
    names: environment.names.filter((name) => (name.integration ?? null) === integration),
  }
}

/** `1 key`, `3 keys`. */
export const keysWord = (count: number): string => `${count} ${count === 1 ? 'key' : 'keys'}`

export const NOT_DECLARED = 'not declared'
export const UNKNOWN = 'unknown'

/** Why a Runtime that declares no environment shows no names. */
export const UNDECLARED_TITLE =
  'Its Runtime declares no environment: what each Environment must set is not known.'

/** What a chip says of what a user needs: its keys, `not declared` or `unknown`; none for none. */
export function needsLabel(needs: EnvironmentNeeds): string | undefined {
  if (needs.status === 'undeclared') return NOT_DECLARED
  if (needs.status === 'unknown') return UNKNOWN
  return needs.names.length === 0 ? undefined : keysWord(needs.names.length)
}

/** What a name is, in a word: `secret`, `variable`, or a kind a later SDK adds. */
export const kindWord = (name: EnvironmentNameLink): string => name.kind

/** What a name asks of an Environment: `required`, `optional`, or the default it takes. */
export function needWord(name: EnvironmentNameLink): string {
  if (name.default !== undefined) return `default ${name.default}`
  return name.required ? 'required' : 'optional'
}

/** Read on hover: each name and what it is, one a line; or why none is known. */
export function needsTitle(needs: EnvironmentNeeds): string {
  if (needs.status === 'undeclared') return UNDECLARED_TITLE
  if (needs.status === 'unknown') return needs.reason
  return needs.names.map((name) => `${name.name} · ${kindWord(name)}, ${needWord(name)}`).join('\n')
}

// ── how one Environment stands ──

/** How a state reads: set, refused by a deploy, or left open (a default, an optional name). */
export type StateKind = 'set' | 'refused' | 'open'

export function stateKind(state: EnvironmentNameState): StateKind {
  if (state === 'set') return 'set'
  return state === 'default' || state === 'unset' ? 'open' : 'refused'
}

/** A state in a few words; a refusal's own words are the SDK's (`message`). */
export function stateWord(state: EnvironmentNameState, name: EnvironmentNameLink): string {
  switch (state) {
    case 'set':
      return 'set'
    case 'default':
      return name.default === undefined ? 'its default' : `default ${name.default}`
    case 'unset':
      return 'not set'
    case 'secret-missing':
    case 'variable-unset':
    case 'no-secrets-file':
      return 'missing'
    case 'secret-empty':
      return 'empty'
    case 'secret-in-vars':
      return 'in vars, not secrets'
    case 'variable-in-secrets':
      return 'in secrets, not vars'
    case 'binding-collision':
      return 'bound as a service'
  }
}

/** What an Environment's row says after its dots: what a deploy would refuse, or that none. */
export interface SettingsSummary {
  readonly label: string
  readonly tone: 'success' | 'destructive' | 'muted'
  readonly title?: string
}

export function settingsSummary(settings: EnvironmentSettings): SettingsSummary {
  if (settings.status === 'unknown')
    return { label: UNKNOWN, tone: 'muted', title: settings.reason }
  const refused = Object.values(settings.names).filter(
    (entry) => stateKind(entry.state) === 'refused',
  )
  if (refused.length === 0) return { label: 'all set', tone: 'success' }
  const missing = refused.every((entry) =>
    ['secret-missing', 'variable-unset', 'no-secrets-file', 'secret-empty'].includes(entry.state),
  )
  return {
    label: `${refused.length} ${missing ? 'missing' : 'to fix'}`,
    tone: 'destructive',
    title: refused.flatMap((entry) => (entry.message ? [entry.message] : [])).join('\n'),
  }
}
