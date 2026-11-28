import type { KernelCommandOpts } from '../../connection'
import type { CommandDefinition } from '../../program/index'

import { formatKernelError } from '../../connection/errors'
import {
  INVITATION_PROFILES,
  inviteToInstance,
  type InvitationProfile,
} from '../../lib/instance/invite'
import { log, withSpinner } from '../../lib/terminal/log'
import { isMachine, outputForMachine } from '../../lib/terminal/output'

type InviteOpts = KernelCommandOpts & {
  profile?: InvitationProfile
  name?: string
}

export default {
  name: 'invite',
  description: "Invite a person into an instance through the instance's Shell",
  afterHelpText: `
Behavior:
  Runs in the Instance itself, as the selected identity, through its Shell:
  User.create finds or creates the account of the email, the account is given
  its Shell profile (workspace.member by default, workspace.admin with
  --profile admin), then Invitation.send records the invitation and has Admin
  email it.

  The caller needs an account in the Instance allowed to invite (the Shell
  workspace.admin profile, which holds user.writer). The Instance's creator
  holds it from their owner activation; anyone else asks the creator or an
  administrator.

  The command returns once the invitation run started. The invitation stays
  pending until the first sign-in from its link, a resend, a cancel or its
  expiry after 7 days; inviting the same email again resends it.

Examples:
  $ astrale instance invite my-app person@example.com
  $ astrale instance invite my-app person@example.com --profile admin --name "Ada Lovelace"
  $ astrale instance invite my-app person@example.com --json
`,
  arguments: [
    { name: 'instance', description: 'Instance slug or bookmark', required: true },
    { name: 'email', description: 'Email address to invite', required: true },
  ],
  options: [
    {
      flags: '--profile <profile>',
      description: 'Shell profile the account receives (default: member)',
      choices: [...INVITATION_PROFILES],
    },
    {
      flags: '--name <name>',
      description: 'Displayed name of an account created by the invitation (default: the email)',
    },
  ],
  action: async (instance: string, email: string, opts: InviteOpts) => {
    try {
      const invitation = await withSpinner(
        `Inviting ${email} to ${instance}`,
        !isMachine(opts),
        () =>
          inviteToInstance(opts, instance, {
            email,
            profile: opts.profile ?? 'member',
            ...(opts.name === undefined ? {} : { name: opts.name }),
          }),
        { success: () => `Invitation sent to ${email}` },
      )

      if (outputForMachine(invitation, opts)) return
      log.dim(`  user: ${invitation.user}${invitation.created ? ' (created)' : ''}`)
      log.dim(
        `  profile: workspace.${invitation.profile}${invitation.granted ? '' : ' (already held)'}`,
      )
      log.dim(`  status: ${invitation.status}`)
      if (invitation.execution !== undefined) {
        log.dim(`  execution: ${invitation.execution.id}`)
      }
    } catch (error) {
      await formatKernelError(error, isMachine(opts), undefined, opts.debug)
      process.exit(1)
    }
  },
} satisfies CommandDefinition
