import type { CommandDefinition } from '../../program/index'

import { createIdentity } from '../../identity/index'
import {
  acceptSigningAlgorithm,
  DEFAULT_SIGNING_ALGORITHM,
  SIGNING_ALGORITHMS,
} from '../../keys/index'
import { log } from '../../lib/terminal/log'
import { outputForMachine, RAW_OUTPUT_OPTIONS, type RawOutputOpts } from '../../lib/terminal/output'

export default {
  name: 'create',
  description: 'Create a new identity',
  arguments: [{ name: 'name', description: 'Identity name', required: true }],
  afterHelpText: `
Key algorithm:
  New keys use ${DEFAULT_SIGNING_ALGORITHM}. Choose another with --algorithm only when every Kernel
  that must verify this identity accepts it. Existing identities keep the key they have.

Example:
  $ astrale identity create alice
`,
  options: [
    { flags: '--subject <sub>', description: 'Custom subject (defaults to name)' },
    { flags: '--local', description: 'Local-only identity (default)' },
    { flags: '--remote', description: 'Remote (cloud-synced) identity - requires cloud login' },
    {
      flags: '--algorithm <alg>',
      description: `Signing key algorithm: ${SIGNING_ALGORITHMS.join(', ')} (default ${DEFAULT_SIGNING_ALGORITHM})`,
    },
    ...RAW_OUTPUT_OPTIONS,
  ],
  action: async (
    name: string,
    opts: {
      subject?: string
      local?: boolean
      remote?: boolean
      algorithm?: string
    } & RawOutputOpts,
  ) => {
    const mode = opts.remote ? 'remote' : 'local'
    const algorithm = acceptSigningAlgorithm(opts.algorithm)
    const identity = await createIdentity(name, {
      subject: opts.subject,
      mode,
      algorithm,
    })
    if (outputForMachine({ name, ...identity, algorithm }, opts)) return
    log.success(
      `Created identity "${name}" (subject: ${identity.subject}, mode: ${identity.mode}, algorithm: ${algorithm})`,
    )
  },
} satisfies CommandDefinition
