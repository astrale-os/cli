import type { CommandDefinition } from '../../program/index'

import { formatKernelError } from '../../connection/errors'
import { AstraleError } from '../../errors'
import {
  ADMIN_TARGET_OPTIONS,
  FLEET_OPTION,
  ORGANIZATION_OPTION,
  PLACE_OPTION,
} from '../../lib/admin/target'
import { ALIAS_DOMAIN } from '../../lib/instance/address'
import { provisionInstance, type ProvisionOpts } from '../../lib/instance/provision'
import { isMachine, output } from '../../lib/terminal/output'
import { promptText } from '../../lib/terminal/prompt'
import { newDomainError } from '../../setup/util'

export default {
  name: 'create',
  description: 'Create an instance through Admin and verify owner access',
  afterHelpText: `
Behavior:
  Requests a new Instance from the configured Admin Domain. The caller must be
  logged in with WorkOS. Admin owns infrastructure placement. The new instance
  is bookmarked after its owner access is finalized and verified. An existing
  active target is preserved; with no active target, the new instance becomes active.
  A bookmark name already pointing elsewhere is preserved and reported separately
  from the successful creation, with a command to bookmark under an unused name.
  To switch afterwards, run astrale instance use <bookmark-name>. If finalization
  is interrupted, rerun the same create command with the same Admin target options
  (--admin, --admin-url, --domain-issuer), Organization (--organization), place
  (--on or --fleet), operation (--operation) and creator's WorkOS identity (--as).
  The instance belongs to one Organization in which the caller may create: the one
  --organization names or, without it, the only one. It is created where the
  subscription of that Organization opens, within the quota of its plan; --on
  chooses when it opens several places. --fleet creates in a Fleet the caller was
  given access to instead, whether the subscription opens it or not.
  Admin verifies and resumes its retained creation receipt; the Instance and
  reserved owner are not recreated.
  An unfinished journey returns a nonzero exit status with the retained receipt.
  A refused creation fails its operation, for example INSTANCE_CAPACITY_UNAVAILABLE
  when the Fleet has no ready consumer Host: the command stops at once and names
  the operation and the cause. Replaying that --operation returns the same
  refusal; once the cause is fixed, rerun without --operation.

  The domain is the alias people open, <name>.${ALIAS_DOMAIN}. The instance also
  gets a permanent domain, which never changes; both designate it afterwards.

  Run with no domain in a terminal and it prompts for one (validated live). With
  no TTY — or --ci / --no-prompt — the argument is required up front, so
  piped / CI / agent runs fail fast instead of waiting on input.

Examples:
  $ astrale auth login
  $ astrale instance create demo.${ALIAS_DOMAIN}
  $ astrale instance create demo.${ALIAS_DOMAIN} --organization '@<organization-id>'
`,
  arguments: [
    {
      name: 'id',
      description: `Domain of the new instance (<name>.${ALIAS_DOMAIN})`,
      required: false,
    },
  ],
  options: [
    ...ADMIN_TARGET_OPTIONS,
    ORGANIZATION_OPTION,
    PLACE_OPTION,
    {
      ...FLEET_OPTION,
      description: 'Fleet to create in when you were given access to it, as @<id>',
    },
    {
      flags: '--operation <id>',
      description: 'Reuse an exact create operation id for explicit retry and recovery',
    },
  ],
  action: async (id: string | undefined, opts: ProvisionOpts) => {
    try {
      // Prompt for the domain when omitted, with live validation. A terminal the
      // CLI may not question — piped, --ci / --no-prompt, CI — makes promptText
      // yield undefined, so the argument becomes required and the run fails
      // fast instead of hanging.
      if (!id)
        id = await promptText(`Instance domain (acme.${ALIAS_DOMAIN})`, {
          ...opts,
          validate: newDomainError,
        })
      if (!id) {
        // AstraleError, not Error: `fatal` keeps a coded error's message and
        // drops a plain one behind "unexpected internal failure" — and this is
        // exactly what a piped / --no-prompt / agent run lands on.
        throw new AstraleError(
          'MISSING_ARG',
          '`instance create` needs a domain when the terminal cannot be prompted.',
          `astrale instance create demo.${ALIAS_DOMAIN}`,
        )
      }

      const { created, access, bookmark } = await provisionInstance(id, opts)

      if (
        created.state !== 'ready' ||
        access?.status !== 'completed' ||
        bookmark?.status === 'pending'
      ) {
        process.exitCode = 1
      }

      if (isMachine(opts)) {
        output(
          {
            ...created,
            ...(access === undefined ? {} : { access }),
            ...(bookmark === undefined ? {} : { bookmark }),
          },
          opts,
        )
        return
      }
    } catch (e) {
      await formatKernelError(e, isMachine(opts), undefined, opts.debug)
      process.exit(1)
    }
  },
} satisfies CommandDefinition
