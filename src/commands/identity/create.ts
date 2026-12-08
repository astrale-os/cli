import type { CommandDefinition } from '../../program/index'

import { createIdentity } from '../../identity/index'
import {
  CLASSICAL_SIGNING_ALGORITHM,
  DEFAULT_SIGNING_ALGORITHM,
  resolveSigningAlgorithm,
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
  New keys use ${DEFAULT_SIGNING_ALGORITHM} (post-quantum, FIPS 204) by default. The CLI falls back
  to ${CLASSICAL_SIGNING_ALGORITHM} and says so when this Node runtime cannot generate
  ${DEFAULT_SIGNING_ALGORITHM} (Node before 24.7), or when the Astrale release it is built against
  cannot register ML-DSA identities yet. Choose a classical algorithm with --algorithm when a
  Kernel that must verify this identity does not accept ML-DSA yet.

Example:
  $ astrale identity create alice
  $ astrale identity create legacy-bot --algorithm ${CLASSICAL_SIGNING_ALGORITHM}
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
    const resolved = await resolveSigningAlgorithm(opts.algorithm)
    if (resolved.fallbackReason === 'runtime') {
      log.warn(
        `This runtime (Node ${process.versions.node}) cannot generate ${resolved.fallbackFrom} keys; ` +
          `creating a ${resolved.algorithm} key instead. Use Node 24.7 or later for post-quantum keys.`,
      )
    }
    const identity = await createIdentity(name, {
      subject: opts.subject,
      mode,
      algorithm: resolved.algorithm,
    })
    if (outputForMachine({ name, ...identity, algorithm: resolved.algorithm }, opts)) return
    log.success(
      `Created identity "${name}" (subject: ${identity.subject}, mode: ${identity.mode}, algorithm: ${resolved.algorithm})`,
    )
  },
} satisfies CommandDefinition
