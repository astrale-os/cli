import type { IdentityStore } from '../identity/index'
import type { InstanceStore } from '../lib/instance/bookmarks'
import type { CommandDefinition } from '../program/index'

import { AstraleError } from '../errors'
import { findIdentity, readIdentities, resolveIdentityName, setDefault } from '../identity/index'
import { readInstances, resolveInstanceKey } from '../lib/instance/bookmarks'
import { log } from '../lib/terminal/log'
import instanceUseCommand from './instance/use'

type UseOpts = {
  identity?: boolean
  instance?: boolean
  adoptDefault?: boolean
  skipJwksCheck?: boolean
}

type UseTarget =
  | { kind: 'identity'; name: string }
  | { kind: 'instance'; name: string }
  | { kind: 'ambiguous'; name: string }
  | { kind: 'missing'; name: string }

/** What `astrale use <name>` names: an identity, an instance, both, or neither. */
export function resolveUseTarget(
  name: string,
  instances: InstanceStore,
  identities: IdentityStore,
): UseTarget {
  const identityExists = findIdentity(identities, name) !== undefined
  const instanceKey = resolveInstanceKey(instances, name)

  if (identityExists && instanceKey) return { kind: 'ambiguous', name }
  if (identityExists) return { kind: 'identity', name }
  if (instanceKey) return { kind: 'instance', name: instanceKey }
  return { kind: 'missing', name }
}

async function useIdentity(name: string): Promise<void> {
  await setDefault(name)
  log.success(`Active identity set to "${name}"`)
}

export default {
  name: 'use',
  description: 'Set the active identity or instance when the name is unambiguous',
  afterHelpText: `
Behavior:
  \`astrale use <name>\` is a convenience resolver for local CLI context. It
  switches identity when <name> is only an identity, switches instance when
  <name> is only an instance, and refuses ambiguous names. In scripts, prefer
  the explicit namespace commands or pass --identity / --instance.

Examples:
  $ astrale use staging
  $ astrale use alice
  $ astrale use staging --instance
  $ astrale use alice --identity
`,
  arguments: [
    {
      name: 'name',
      description: 'Identity (name or account email) or instance name',
      required: true,
    },
  ],
  options: [
    { flags: '--identity', description: 'Treat <name> as an identity' },
    { flags: '--instance', description: 'Treat <name> as an instance' },
    { flags: '--adopt-default', description: 'When using an instance, adopt its default identity' },
    { flags: '--skip-jwks-check', description: 'When using an instance, skip the JWKS check' },
  ],
  action: async (nameOrEmail: string, opts: UseOpts) => {
    // Only an account's email holds an `@`: neither a name nor a domain does.
    const name = await resolveIdentityName(nameOrEmail)
    if (opts.identity && opts.instance) {
      throw new AstraleError('INVALID_FLAG', 'Choose either --identity or --instance, not both.')
    }

    if (opts.identity) {
      await useIdentity(name)
      return
    }

    if (opts.instance) {
      await instanceUseCommand.action(name, opts)
      return
    }

    const [instances, identities] = await Promise.all([readInstances(), readIdentities()])
    const target = resolveUseTarget(name, instances, identities)

    if (target.kind === 'identity') {
      await useIdentity(target.name)
      return
    }

    if (target.kind === 'instance') {
      await instanceUseCommand.action(target.name, opts)
      return
    }

    if (target.kind === 'ambiguous') {
      throw new AstraleError(
        'NAME_AMBIGUOUS',
        `Both an identity and an instance are named "${name}".`,
        `Use: astrale identity use ${name} or astrale instance use ${name}`,
      )
    }

    throw new AstraleError(
      'NAME_NOT_FOUND',
      `No identity or instance named "${name}".`,
      'Try: astrale identity list or astrale instance list',
    )
  },
} satisfies CommandDefinition
