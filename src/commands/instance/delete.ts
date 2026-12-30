import type { KernelCommandOpts } from '../../connection'
import type { CommandDefinition } from '../../program/index'

import { AdminInstanceNotFoundError, nameOfInstance } from '../../admin/instance'
import { formatKernelError } from '../../connection/errors'
import { readIdentities } from '../../identity'
import { deleteOwnedInstance } from '../../lib/admin/instances'
import { ADMIN_TARGET_OPTIONS, type AdminTargetCommandOpts } from '../../lib/admin/target'
import {
  readInstances,
  removeDeletedInstanceBookmark,
  resolveInstanceKey,
} from '../../lib/instance/bookmarks'
import { removeDeletedInstanceRootIdentity } from '../../lib/instance/root-cleanup'
import { log, withSpinner } from '../../lib/terminal/log'
import { isMachine, outputForMachine } from '../../lib/terminal/output'

type DeleteOpts = KernelCommandOpts &
  AdminTargetCommandOpts & {
    keepBookmark?: boolean
  }

export default {
  name: 'delete',
  description: 'Delete an admin-managed instance through the admin kernel',
  afterHelpText: `
Behavior:
  Calls Instance.delete on the configured admin kernel: best-effort decommission
  of the instance's route and tenant reservation, then removes the Instance
  projection. A same-name local bookmark is removed after the delete succeeds
  unless --keep-bookmark is passed.
  The matching <slug>-root identity and its unshared key are also removed, even
  with --keep-bookmark. If it was the default identity, the first remaining
  identity becomes default. An unrelated or concurrently replaced identity is
  preserved and reported; an alias sharing the key keeps that key.
`,
  arguments: [{ name: 'id', description: 'Instance domain or Node ID', required: true }],
  options: [
    ...ADMIN_TARGET_OPTIONS,
    { flags: '--keep-bookmark', description: 'Do not remove a same-name local bookmark' },
  ],
  action: async (id: string, opts: DeleteOpts) => {
    // Teardown walks services + deprovisions — same saga-sized budget as create.
    opts = { ...opts, timeout: opts.timeout ?? '240000' }
    try {
      const identities = await readIdentities()
      const result = await withSpinner(
        `Deleting instance ${id}`,
        !isMachine(opts),
        () => deleteOwnedInstance(opts, id),
        {
          success: (deleted) =>
            `Deleted instance: ${deleted.url === '' ? id : nameOfInstance(deleted)}`,
        },
      )

      const localRootIdentity =
        result.state === 'deleted'
          ? await removeDeletedInstanceRootIdentity(result, identities)
          : undefined
      if (localRootIdentity) {
        if (localRootIdentity.status === 'retained' || localRootIdentity.status === 'error')
          log.warn(`Root identity ${localRootIdentity.name}: ${localRootIdentity.reason}`)
        else if (!isMachine(opts) && localRootIdentity.status === 'removed') {
          log.success(`Removed root identity: ${localRootIdentity.name}`)
          if (localRootIdentity.keyRetained) log.info('Kept the key shared by another identity.')
        }
      }

      if (!opts.keepBookmark && result.state === 'deleted')
        await removeDeletedInstanceBookmark(result)

      if (
        outputForMachine({ ...result, ...(localRootIdentity ? { localRootIdentity } : {}) }, opts)
      )
        return
    } catch (e) {
      // Bookmark-only id → no admin Instance → kernel NOT_FOUND. Point to
      // `forget` (local drop) instead of surfacing the raw path error.
      if (
        e instanceof AdminInstanceNotFoundError &&
        resolveInstanceKey(await readInstances(), id)
      ) {
        log.error(`No admin-managed instance "${id}".`)
        log.dim(`  hint: it's a local bookmark — drop it with: astrale instance forget ${id}`)
        process.exit(1)
      }
      await formatKernelError(e, isMachine(opts), undefined, opts.debug, {
        sent: {
          again:
            'Run the same command again: it continues a deletion under way, and finds no Instance once it is deleted.',
        },
      })
      process.exit(1)
    }
  },
} satisfies CommandDefinition
