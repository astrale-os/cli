import chalk from 'chalk'

import type { CommandDefinition } from '../../program/index'

import { getDefault, type IdentityProfile } from '../../identity/index'
import { mailbox } from '../../lib/terminal/format'
import { outputForMachine, RAW_OUTPUT_OPTIONS, type RawOutputOpts } from '../../lib/terminal/output'

type WhoamiResult = {
  name: string
  subject: string
  /** Present when the identity's IdP asserted its account's email or name. */
  profile?: IdentityProfile
}

export default {
  name: 'whoami',
  description: 'Show the current default identity',
  options: [...RAW_OUTPUT_OPTIONS],
  action: async (opts: RawOutputOpts) => {
    const identity = await getDefault()
    const result: WhoamiResult = {
      name: identity.name,
      subject: identity.subject,
      profile: identity.profile,
    }
    if (outputForMachine(result, opts)) return
    const account = result.profile ? ` ${mailbox(result.profile)}` : ''
    console.log(`${chalk.bold(result.name)}${account} (subject: ${result.subject})`)
  },
} satisfies CommandDefinition
