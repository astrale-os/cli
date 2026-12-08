import { expect, test } from 'bun:test'

import { STUDIO_HOST_VERSION, type StudioHost } from '../host'
import { hostProblem, studioHost, StudioHostMissing } from './host'
import { installTestHost } from './test-host'

test('a server given no host says so by name; one given a host serves it', () => {
  expect(() => studioHost()).toThrow(StudioHostMissing)
  const host = installTestHost()
  expect(studioHost()).toBe(host)
})

test('a host of another version is refused, naming both versions', () => {
  const host = installTestHost()
  expect(hostProblem(host)).toBeUndefined()
  const other = { ...host, version: STUDIO_HOST_VERSION + 1 } as unknown as StudioHost
  expect(hostProblem(other)).toBe(
    `This Studio takes a CLI host of version ${STUDIO_HOST_VERSION}; the CLI gave version ${STUDIO_HOST_VERSION + 1}.`,
  )
})
