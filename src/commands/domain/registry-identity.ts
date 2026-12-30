import chalk from 'chalk'

import type { AdminConnectionOptions } from '../../connection'
import type { AstraleConfig } from '../../lib/config'
import type { InstanceStore } from '../../lib/instance/bookmarks'

import { adminSessionOptions } from '../../connection'
import { resolveAdminConnectionTarget } from '../../connection/target'
import { findIdentity, getDefault, readIdentities, type IdentityStore } from '../../identity'
import { readConfig } from '../../lib/config'

/** An install's options, with the identity that reads the Admin registry when it is named. */
export type RegistryIdentityOptions = AdminConnectionOptions & {
  /** `--registry-as`: the identity that reads the registry; `--as` still installs. */
  readonly registryAs?: string
}

interface Dependencies {
  readonly config: () => Promise<AstraleConfig>
  readonly identities: () => Promise<IdentityStore>
  readonly defaultIdentity: () => Promise<{ readonly name: string }>
  readonly instances?: InstanceStore
  readonly note: (line: string) => void
}

const said = new Set<string>()

const defaults: Dependencies = {
  config: readConfig,
  identities: readIdentities,
  defaultIdentity: getDefault,
  note: (line) => {
    // The versions, then the broken dependents, may each read the registry: say it once.
    if (said.has(line)) return
    said.add(line)
    process.stderr.write(`${chalk.dim(line)}\n`)
  },
}

/**
 * The options of the Admin session that reads the registry for an install. It reads as the
 * installer (`--as`), or as `--registry-as` when given.
 *
 * An instance Root signs under its own Kernel's issuer: Admin holds no account for it and refuses
 * it. Admin then reads as the account a command without `--as` would use there, and the CLI says
 * so. Any other `--as` is kept, even one Admin refuses: an account never stands in for another one
 * the operator named.
 */
export async function registrySessionOptions(
  options: RegistryIdentityOptions,
  dependencies: Partial<Dependencies> = {},
): Promise<AdminConnectionOptions> {
  const deps = { ...defaults, ...dependencies }
  const session = adminSessionOptions(options)
  if (options.registryAs !== undefined) return { ...session, as: options.registryAs }
  if (options.as === undefined) return session
  const installer = findIdentity(await deps.identities(), options.as)
  // A signed-in account or a key without its own issuer can hold an Admin account.
  if (installer === undefined || installer.source === 'idp' || installer.issuer === undefined)
    return session
  const admin = await resolveAdminConnectionTarget(session, await deps.config(), deps.instances)
  if (
    installer.issuer === admin.kernelIssuer ||
    installer.registrations?.[admin.kernelIssuer] !== undefined
  )
    return session
  const reader = admin.defaultIdentity ?? (await deps.defaultIdentity()).name
  if (reader === options.as) return session
  deps.note(
    `→ Admin registry read as ${reader}: ${options.as} belongs to its own instance and only installs. --registry-as names another account.`,
  )
  return { ...session, as: reader }
}
