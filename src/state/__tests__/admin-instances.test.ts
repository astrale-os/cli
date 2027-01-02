import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { AdminInstanceCache } from '../admin-instances'

const ADMIN = 'https://admin.example/api'
const KERNEL = 'https://child.example/api'
const DAY = 24 * 60 * 60 * 1_000

let directory: string
let path: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'astrale-admin-instances-'))
  path = join(directory, 'session', 'admin-instances.json')
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

/** @evidence TEST-CLI-ADMIN-INSTANCE-CACHE */
test('remembers the Instance of one Kernel per Admin, for its age, until forgotten', async () => {
  const cache = new AdminInstanceCache(path)
  expect(await cache.get(ADMIN, KERNEL, 1_000)).toBeUndefined()
  await cache.set(ADMIN, KERNEL, '@instance', 1_000)
  expect((await stat(path)).mode & 0o777).toBe(0o600)
  expect(await cache.get(ADMIN, KERNEL, 2_000)).toBe('@instance')
  expect(await cache.get('https://other.example/api', KERNEL, 2_000)).toBeUndefined()
  expect(await cache.get(ADMIN, 'https://other.example/api', 2_000)).toBeUndefined()
  expect(await cache.get(ADMIN, KERNEL, 999)).toBeUndefined()
  expect(await cache.get(ADMIN, KERNEL, 1_000 + 30 * DAY)).toBeUndefined()

  await cache.set(ADMIN, KERNEL, undefined, 2_000)
  expect(await cache.get(ADMIN, KERNEL, 2_000)).toBeUndefined()
})

test('reads anything but an Instance id as a miss', async () => {
  const cache = new AdminInstanceCache(path)
  await cache.set(ADMIN, KERNEL, '@instance', 1_000)
  const stored = await readFile(path, 'utf8')
  for (const instance of ['"instance"', '"@a::b"', '7', 'null']) {
    await writeFile(path, stored.replace('"@instance"', instance))
    expect(await cache.get(ADMIN, KERNEL, 2_000)).toBeUndefined()
  }
})
