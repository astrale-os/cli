import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { close, listen, PORTS, taken } from '../../__tests__/fixtures/ports'
import { findFreePort } from '../port'
import { withViewPortAllocationLock } from '../view/port-allocation'

let tmp: string

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'astrale-view-port-'))
})

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true })
})

describe('view port allocation', () => {
  test('serializes concurrent probe-then-listen allocations', async () => {
    const { start, span } = PORTS.viewPortAllocation
    const lockPath = join(tmp, 'ports.lock')

    let inside = 0
    const allocate = (base: number) =>
      withViewPortAllocationLock(async () => {
        // The ports alone do not show it: two probes at once each see the other's port as busy.
        expect(++inside).toBe(1)
        const port = await findFreePort(base, start + span - base)
        if (port === null) throw new Error('test port window exhausted')

        await Bun.sleep(40)
        return listen(port).finally(() => inside--)
      }, lockPath)

    // Another process may take the port between the probe and the bind.
    for (let attempt = 0; ; attempt++) {
      const base = start + attempt * 10
      const allocations = await Promise.allSettled([allocate(base), allocate(base)])
      await Promise.all(allocations.map((one) => one.status === 'fulfilled' && close(one.value)))
      const refused = allocations.find((one) => one.status === 'rejected')
      if (refused === undefined) return
      if (attempt === 9 || !taken(refused.reason)) throw refused.reason
    }
  })
})
