import { issuer } from '@astrale-os/sdk/auth'

import type { ConnectionTarget } from '../../../connection/target'
import type { SavedOperation, SavedOperations } from '../saved-operation'

/** The Instance a fake Session is opened on, and the local identity it is opened as. */
export const TARGET: ConnectionTarget = {
  url: 'https://kernel.test',
  kernelIssuer: issuer.accept('https://kernel.test'),
}
export const IDENTITY = 'operator'

/** The requests of one test, saved in memory, with the operations each saved and dropped. */
export function heldOperations(): SavedOperations & {
  readonly held: ReadonlyMap<string, SavedOperation>
  readonly log: readonly string[]
} {
  const held = new Map<string, SavedOperation>()
  const log: string[] = []
  return {
    held,
    log,
    path: (operation) => `${operation}.json`,
    read: async (operation) => {
      const saved = held.get(operation)
      if (saved === undefined) throw new Error(`No saved request ${operation}`)
      return saved
    },
    save: async (operation, request) => {
      log.push(`save ${operation}`)
      held.set(operation, structuredClone(request))
    },
    forget: async (operation) => {
      log.push(`forget ${operation}`)
      held.delete(operation)
    },
  }
}
