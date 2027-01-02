import type { KernelCommandOpts } from '../../../connection'
import type { AdminTargetCommandOpts } from '../../../lib/admin/target'
import type { CommandDefinition } from '../../../program'

import { formatKernelError } from '../../../connection/errors'
import { AstraleError } from '../../../errors'
import { ADMIN_TARGET_OPTIONS } from '../../../lib/admin/target'
import { shellCommand } from '../../../lib/shell-command'
import { isMachine } from '../../../lib/terminal/output'

/** Kept, with the arguments it took, only to send who still runs it to `--root`. */
export default {
  name: 'import',
  description: 'Removed: pass --root to a command to act as the instance root',
  arguments: [{ name: 'instance', description: 'Instance domain or id', required: true }],
  options: [
    ...ADMIN_TARGET_OPTIONS,
    { flags: '--yes', description: 'Accepted for older scripts; has no effect' },
  ],
  afterHelpText: `
Behavior:
  Always fails: an instance's root private key never leaves the platform. To act
  as root, pass --root to the command itself. The CLI asks Admin for a token
  of a few minutes, as the account that owns the instance, and keeps it in memory.

Examples:
  $ astrale get @self -i demo.on.astrale.cloud --root
  $ astrale domain install <url> -i demo.on.astrale.cloud --root
`,
  action: async (instance: string, opts: KernelCommandOpts & AdminTargetCommandOpts) => {
    await formatKernelError(
      new AstraleError(
        'ROOT_IMPORT_REMOVED',
        'Root identities are no longer imported: the root key of an instance never leaves the platform.',
        `Pass --root to the command that needs it: ${shellCommand(['astrale', '<command>', '-i', instance, '--root'])}`,
      ),
      isMachine(opts),
      undefined,
      opts.debug,
    )
    process.exit(1)
  },
} satisfies CommandDefinition
