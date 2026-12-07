/**
 * Whose rights a function's calls act with, as its behavior data places them: the Domain's
 * (`executor`), the caller's, or not known. Behavior data that places no call says nothing of it.
 * Pure.
 */
import type { CallAuthority, CallSite } from '@shared/contracts/schema'

/** The order a row says them in: the norm first. */
export const AUTHORITY_ORDER: readonly CallAuthority[] = ['executor', 'caller', 'unknown']

/** What each says on hover, in a few words. */
export const AUTHORITY_WORDS: Readonly<Record<CallAuthority, string>> = {
  executor: "as the Domain · the caller's rules are not checked here",
  caller: 'as the caller',
  unknown: 'as whom is not known',
}

/**
 * The authorities a function's calls of `names` act with, each once, in `AUTHORITY_ORDER`.
 * Undefined when its behavior data places no call (it predates placing them): nothing is said then.
 * A name it places no call of is `unknown`: it is called where the reading could not place it.
 */
export function authoritiesOf(
  sites: readonly CallSite[] | undefined,
  kind: 'query' | 'mutation' | 'kernel',
  names: readonly string[],
): readonly CallAuthority[] | undefined {
  if (sites === undefined || names.length === 0) return undefined
  const found = new Set<CallAuthority>()
  for (const name of names) {
    const placed = sites.filter((site) => site.kind === kind && site.name === name)
    if (placed.length === 0) found.add('unknown')
    for (const site of placed) found.add(site.as ?? 'unknown')
  }
  return AUTHORITY_ORDER.filter((each) => found.has(each))
}
