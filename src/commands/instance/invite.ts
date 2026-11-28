import type { KernelCommandOpts } from '../../connection'
import type { CommandDefinition } from '../../program/index'

import { formatKernelError } from '../../connection/errors'
import {
  INVITATION_PROFILES,
  inviteToInstance,
  parseExpiresInDays,
  type InvitationProfile,
} from '../../lib/instance/invite'
import { log, withSpinner } from '../../lib/terminal/log'
import { isMachine, outputForMachine } from '../../lib/terminal/output'

type InviteOpts = KernelCommandOpts & {
  profile?: InvitationProfile
  name?: string
  expiresInDays?: string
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
  expiry: after 7 days by default, or after --expires-in-days (1 to 30) days.
  Inviting the same email again resends it; with --expires-in-days the
  invitation takes that lifetime, without it keeps the one it had.

  --expires-in-days needs a Shell that knows the field; an older Shell refuses
  it (EXPIRES_IN_DAYS_UNSUPPORTED) and the command asks to retry without it.
  Running the command again also finishes an invitation whose earlier run
  stopped after the account was created.

  An Instance whose Shell is too old for this path (no workspace profiles, or
  an older User.create) is invited through Admin's Instance.inviteUser
  instead, with a warning. That fallback grants member access only, and needs
  you to manage the Instance in Admin.

Examples:
  $ astrale instance invite my-app person@example.com
  $ astrale instance invite my-app person@example.com --profile admin --name "Ada Lovelace"
  $ astrale instance invite my-app person@example.com --expires-in-days 14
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
    {
      flags: '--expires-in-days <days>',
      description: 'Days the invitation waits for the first sign-in, from 1 to 30 (default: 7)',
    },
  ],
  action: async (instance: string, email: string, opts: InviteOpts) => {
    try {
      const expiresInDays = parseExpiresInDays(opts.expiresInDays)
      const invitation = await withSpinner(
        `Inviting ${email} to ${instance}`,
        !isMachine(opts),
        () =>
          inviteToInstance(opts, instance, {
            email,
            profile: opts.profile ?? 'member',
            ...(opts.name === undefined ? {} : { name: opts.name }),
            ...(expiresInDays === undefined ? {} : { expiresInDays }),
          }),
        { success: () => `Invitation sent to ${email}` },
      )

      if (outputForMachine(invitation, opts)) return
      if (invitation.via === 'admin') {
        log.warn(
          `  This Instance's Shell is too old to invite (${invitation.reason}): invited through Admin's Instance.inviteUser instead. Upgrade its Shell to invite through it.`,
        )
        log.dim(`  invitation: ${invitation.invitation.id}`)
        log.dim(`  state: ${invitation.invitation.state}`)
        log.dim('  profile: member')
        if (invitation.expiresInDays !== undefined) {
          log.dim(`  expires: ${invitation.expiresInDays} days after sending`)
        }
        return
      }
      log.dim(`  user: ${invitation.user}${invitation.created ? ' (created)' : ''}`)
      log.dim(
        `  profile: workspace.${invitation.profile}${invitation.granted ? '' : ' (already held)'}`,
      )
      if (invitation.expiresInDays !== undefined) {
        log.dim(`  expires: ${invitation.expiresInDays} days after sending`)
      }
      log.dim(`  status: ${invitation.status}`)
      if (!invitation.created && !invitation.granted) {
        log.dim(
          '  note: the account and its profile were already in place; this run sent the invitation (it completes an earlier partial run, or resends a pending one)',
        )
      }
      if (invitation.execution !== undefined) {
        log.dim(`  execution: ${invitation.execution.id}`)
      }
    } catch (error) {
      await formatKernelError(error, isMachine(opts), undefined, opts.debug)
      process.exit(1)
    }
  },
} satisfies CommandDefinition
