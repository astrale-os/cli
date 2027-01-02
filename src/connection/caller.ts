import chalk from 'chalk'

import type { ConnectionOptions, ConnectionTarget } from './target'

import { getDefault, readIdentities } from '../identity/registry'
import { isManagedRoute } from '../lib/instance/bookmarks'
import { log } from '../lib/terminal/log'
import { isMachine } from '../lib/terminal/output'

/**
 * Who a command calls an instance as, and where that choice came from: written on stderr before
 * the first call, so a person or an agent always sees the account at work. An account picked by a
 * default, on a machine holding several accounts, is a warning for an agent: it names `--as`.
 */
export type CallerSource = 'as' | 'root' | 'bookmark' | 'default' | 'creds' | 'anonymous'

export interface CallerChoice {
  /** The local identity the command signs as; absent for root, a raw credential or no credential. */
  readonly identity?: string
  readonly source: CallerSource
}

/** The account `options` select on `target`, in the order the credential resolves it. */
export async function callerChoice(
  options: Pick<ConnectionOptions, 'as' | 'root' | 'creds' | 'anonymous'>,
  target: Pick<ConnectionTarget, 'defaultIdentity'>,
  readDefault: () => Promise<{ readonly name: string }> = getDefault,
): Promise<CallerChoice> {
  if (options.anonymous === true) return { source: 'anonymous' }
  if (options.root === true) return { source: 'root' }
  if (options.creds !== undefined) return { source: 'creds' }
  if (options.as !== undefined) return { identity: options.as, source: 'as' }
  if (target.defaultIdentity !== undefined) {
    return { identity: target.defaultIdentity, source: 'bookmark' }
  }
  return { identity: (await readDefault()).name, source: 'default' }
}

/** The instance as a command takes it: its domain, or the name somebody gave its bookmark. */
export function instanceLabel(target: Pick<ConnectionTarget, 'slug' | 'url'>): string {
  try {
    const { host } = new URL(target.url)
    // An older bookmark is named after the slug, which no command takes any more.
    const slug = isManagedRoute(target.url) ? host.split('.')[0] : undefined
    return target.slug === undefined || target.slug === slug ? host : target.slug
  } catch {
    return target.slug ?? target.url
  }
}

/** One line: `→ <instance> · as <identity> (<where the choice came from>)`. */
export function callerLine(
  target: Pick<ConnectionTarget, 'slug' | 'url'>,
  choice: CallerChoice,
): string {
  const instance = instanceLabel(target)
  switch (choice.source) {
    case 'anonymous':
      return `→ ${instance} · anonymous (--anonymous)`
    case 'root':
      return `→ ${instance} · as root (--root)`
    case 'creds':
      return `→ ${instance} · as the holder of --creds`
    case 'as':
      return `→ ${instance} · as ${choice.identity} (--as)`
    case 'bookmark':
      return `→ ${instance} · as ${choice.identity} (default of the ${instance} bookmark)`
    case 'default':
      return `→ ${instance} · as ${choice.identity} (CLI default, \`astrale use\`)`
  }
}

/** Accounts a person signed in with on this machine (IdP identities); keys are not counted. */
async function signedInAccounts(): Promise<number> {
  const store = await readIdentities()
  return Object.values(store.identities).filter((identity) => identity.source === 'idp').length
}

const announced = new Set<string>()

/**
 * Say once per process which account calls which instance. A terminal always reads it. A machine
 * (an agent, a script) reads it only when the command left something implicit: a command naming
 * both its instance and its account learns nothing from it, and keeps its stderr to the one JSON
 * failure it may print. The Admin is one target a command reaches by itself (`domain list` reads
 * its catalog): naming the account is enough there. A default choice, from a machine, on a host
 * with several signed-in accounts, becomes a warning naming `--as`.
 */
export async function announceCaller(
  options: ConnectionOptions & { readonly json?: boolean; readonly raw?: boolean },
  target: Pick<ConnectionTarget, 'slug' | 'url'>,
  choice: CallerChoice,
  accounts: () => Promise<number> = signedInAccounts,
  scope: { readonly admin?: boolean } = {},
): Promise<void> {
  const machine = isMachine(options)
  const named = scope.admin === true || options.instance !== undefined || options.url !== undefined
  const explicit =
    choice.source === 'as' ||
    choice.source === 'root' ||
    choice.source === 'creds' ||
    choice.source === 'anonymous'
  if (machine && named && explicit) return
  const line = callerLine(target, choice)
  if (announced.has(line)) return
  announced.add(line)
  const implicit = choice.source === 'bookmark' || choice.source === 'default'
  if (implicit && machine && (await accounts()) > 1) {
    log.warn(`${line}: no --as. Pass --as ${choice.identity} to name the account.`)
    return
  }
  process.stderr.write(`${chalk.dim(line)}\n`)
}

/** Tests only: forget what this process already announced. */
export function forgetAnnouncedCallers(): void {
  announced.clear()
}
