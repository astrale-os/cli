import type { StudioEvent } from '@shared/contracts/runtime'

import { expect, test } from 'bun:test'

import { reopenOnProject } from './home'

/** Run `event` through the No Project home with a launch that answers `project`. */
async function heard(event: StudioEvent, project: string | null | Error) {
  let reads = 0
  let reopened = 0
  reopenOnProject(
    event,
    async () => {
      reads += 1
      if (project instanceof Error) throw project
      return { project }
    },
    () => (reopened += 1),
  )
  await Bun.sleep(0)
  return { reads, reopened }
}

test('a Project opened elsewhere starts the No Project home again on it', async () => {
  expect(await heard({ type: 'folder' } as StudioEvent, null)).toEqual({ reads: 0, reopened: 1 })
})

test('each connection to the stream reads the launch: a Project opened unheard starts it again', async () => {
  const hello = { type: 'hello' } as StudioEvent
  // opened while the page was not listening: the stream replays nothing, the launch says it
  expect(await heard(hello, '/projects/opened')).toEqual({ reads: 1, reopened: 1 })
  // none open: the page stays
  expect(await heard(hello, null)).toEqual({ reads: 1, reopened: 0 })
  // a launch that cannot be read leaves the page as it is
  expect(await heard(hello, new Error('offline'))).toEqual({ reads: 1, reopened: 0 })
})

test('any other event leaves the No Project home as it is', async () => {
  expect(await heard({ type: 'chats' }, '/projects/opened')).toEqual({
    reads: 0,
    reopened: 0,
  })
})
