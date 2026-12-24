import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'

import { savedRequests } from '../saved-requests'

const ID = '139137b5-af47-47ce-92b2-b64a2b0c63d7'
const schema = z.strictObject({ version: z.literal(1), target: z.string() })
const REQUEST = { version: 1 as const, target: 'https://kernel.test' }

let home: string
let directory: string

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'astrale-saved-requests-'))
  directory = join(home, 'operations', 'pending')
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

/** @evidence TEST-CLI-STATE-SAVED-REQUESTS */
test('keeps one private file per request, exactly as its schema admits it, until it is forgotten', async () => {
  const requests = savedRequests(directory, schema)
  await expect(requests.read(ID)).rejects.toThrow()
  await requests.save(ID, REQUEST)
  expect(await requests.read(ID)).toEqual(REQUEST)
  expect(await readdir(directory)).toEqual([`${ID}.json`])
  expect((await stat(join(directory, `${ID}.json`))).mode & 0o777).toBe(0o600)
  expect((await stat(directory)).mode & 0o777).toBe(0o700)

  // A member the schema does not know, such as a credential, is never written.
  const leaking = { ...REQUEST, token: 'secret' }
  await expect(requests.save(ID, leaking)).rejects.toThrow()
  expect(await requests.read(ID)).toEqual(REQUEST)

  for (const content of [
    '{"version":1',
    JSON.stringify({ ...REQUEST, version: 2 }),
    JSON.stringify(leaking),
    JSON.stringify({ ...REQUEST, target: 'a'.repeat(1_000_000) }),
  ]) {
    await writeFile(join(directory, `${ID}.json`), content)
    await expect(requests.read(ID)).rejects.toThrow()
  }

  await requests.forget(ID)
  await requests.forget(ID)
  expect(await readdir(directory)).toEqual([])
})
