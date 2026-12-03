import { afterEach, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import type { RegistryIndex, Remote } from '../../../../shared/contracts/versions'

import { isOrigin, isVersion } from '../../../../shared/contracts/versions'
import { KERNEL_ORIGIN } from '../../../../shared/contracts/workspace'
import {
  diskStore,
  disposeProjects,
  fakeContext,
  listed,
  publication,
  revision,
  served,
  unanswered,
} from '../test-fixtures'
import { createRegistryReader, INDEX_FRESH_MS } from './reader'

const ORIGIN = 'shell.astrale.ai'

afterEach(disposeProjects)

function reader(index: (origin: string) => Remote<RegistryIndex> | Promise<Remote<RegistryIndex>>) {
  let now = Date.parse('2026-11-26T12:00:00.000Z')
  const { context, recorded } = fakeContext({ domains: [], registry: { index }, now: () => now })
  return {
    registry: createRegistryReader(context.registry, context),
    asked: recorded.registry,
    later: (ms: number) => (now += ms),
  }
}

test('an index stands fresh, then is served at once while one read replaces it', async () => {
  let version = '0.9.1'
  const { registry, asked, later } = reader((origin) =>
    listed(origin, [publication(version, revision('a'))]),
  )
  const first = await registry.index(ORIGIN)
  expect(await registry.index(ORIGIN)).toBe(first)
  expect(asked).toHaveLength(1)

  later(INDEX_FRESH_MS)
  version = '1.0.0'
  // past its freshness the known answer is served, and one read asks again behind it
  expect(await registry.index(ORIGIN)).toBe(first)
  await Bun.sleep(30)
  expect(asked).toHaveLength(2)
  const replaced = await registry.index(ORIGIN)
  expect(replaced.status === 'ok' && replaced.value.publications[0]?.version).toBe('1.0.0')

  expect(await registry.index(ORIGIN, { fresh: true })).not.toBe(replaced)
  expect(asked).toHaveLength(3)
})

test('origins asked together are one question; fresh reads join the one in flight', async () => {
  const pending: Array<() => void> = []
  const { registry, asked } = reader(
    (origin) =>
      new Promise((resolve) =>
        pending.push(() => resolve(listed(origin, [publication('1.0.0', revision(origin))]))),
      ),
  )
  const reads = ['a.astrale.ai', 'b.astrale.ai', 'c.astrale.ai'].map((origin) =>
    registry.index(origin),
  )
  const joined = registry.index('a.astrale.ai', { fresh: true })
  await Bun.sleep(30)
  expect(asked).toEqual([{ indexes: ['a.astrale.ai', 'b.astrale.ai', 'c.astrale.ai'] }])
  for (const resolve of pending) resolve()
  await Promise.all(reads)
  expect(await joined).toBe(await reads[0]!)

  // a Publish forgets the origin: the next read is a new question
  registry.forget('a.astrale.ai')
  const after = registry.index('a.astrale.ai')
  await Bun.sleep(30)
  pending.at(-1)!()
  await after
  expect(asked.at(-1)).toEqual({ indexes: ['a.astrale.ai'] })
})

test('N origins read at once cost at most one question per 32 of them', async () => {
  const { registry, asked } = reader((origin) => listed(origin, []))
  const origins = Array.from({ length: 40 }, (_, index) => `d${index}.astrale.ai`)
  await Promise.all(origins.map((origin) => registry.index(origin)))
  expect(asked.map((question) => 'indexes' in question && question.indexes.length)).toEqual([32, 8])
})

test("a read nobody answered is asked again; the registry's own refusal stands", async () => {
  const answers: Array<Remote<RegistryIndex>> = [
    unanswered('signed-out', 'Not signed in.', 'IDP_SESSION_MISSING'),
    unanswered('not-found', 'Absent.', 'REGISTRY_DOMAIN_NOT_FOUND'),
  ]
  const { registry, asked } = reader(() => answers.shift()!)
  expect(await registry.index(ORIGIN)).toMatchObject({
    status: 'signed-out',
    code: 'IDP_SESSION_MISSING',
  })
  expect(await registry.index(ORIGIN)).toMatchObject({
    status: 'not-found',
    code: 'REGISTRY_DOMAIN_NOT_FOUND',
  })
  expect(await registry.index(ORIGIN)).toMatchObject({ status: 'not-found' })
  expect(asked).toHaveLength(2)
})

test('the Kernel and anything that is not an origin or a version are answered without asking', async () => {
  expect(isOrigin('issues.astrale.ai')).toBe(true)
  expect(isOrigin('--instance=evil')).toBe(false)
  expect(isVersion('0.1.0-beta.63')).toBe(true)
  expect(isVersion('1.0.0+build')).toBe(false)
  const { registry, asked } = reader(() => {
    throw new Error('asked')
  })
  expect((await registry.index('--help')).status).toBe('failed')
  const hostile = publication('--output=/etc/passwd', revision('a'))
  expect((await registry.bundleFile(ORIGIN, hostile)).status).toBe('failed')
  expect(await registry.index(KERNEL_ORIGIN, { fresh: true })).toMatchObject({
    status: 'not-found',
    message: expect.stringContaining('carries no Publication of kernel.astrale.ai'),
  })
  const kernel = publication('1.0.0', revision('k'))
  expect((await registry.bundleFile(KERNEL_ORIGIN, kernel)).status).toBe('not-found')
  expect(asked).toEqual([])
})

const BYTES = 'the bundle of shell 0.9.1'
const DIGEST = `sha256:${createHash('sha256').update(BYTES).digest('hex')}`
const RELEASE = publication('0.9.1', revision('a'))

test('a Publication bundle is fetched once into scratch; one not fetched is asked again', async () => {
  let refuse = true
  const serve = served(BYTES)
  const { context, recorded } = fakeContext({
    domains: [],
    registry: {
      bundle: (origin, version, file) =>
        refuse ? unanswered('offline') : serve(origin, version, file),
    },
  })
  const registry = createRegistryReader(context.registry, context)
  expect((await registry.bundleFile(ORIGIN, RELEASE)).status).toBe('offline')
  refuse = false
  const first = await registry.bundleFile(ORIGIN, RELEASE)
  expect(await registry.bundleFile(ORIGIN, RELEASE)).toBe(first)
  if (first.status !== 'ok') throw new Error(first.message)
  expect(first.value.digest).toBe(DIGEST)
  expect(first.value.file.startsWith(await context.scratch())).toBe(true)
  expect(recorded.registry).toHaveLength(2)
})

test("a bundle is kept on this machine, and read back only while its bytes are its digest's", async () => {
  const store = diskStore()
  const studio = () => {
    const { context, recorded } = fakeContext({
      domains: [],
      store,
      registry: { bundle: served(BYTES) },
    })
    return { registry: createRegistryReader(context.registry, context), context, recorded }
  }
  await studio().registry.bundleFile(ORIGIN, RELEASE)

  const another = studio()
  const kept = await another.registry.bundleFile(ORIGIN, RELEASE)
  if (kept.status !== 'ok') throw new Error(kept.message)
  expect(another.recorded.registry).toEqual([])
  expect(kept.value).toEqual({ file: kept.value.file, digest: DIGEST })
  expect(kept.value.file.startsWith(await another.context.scratch())).toBe(true)
  expect(await readFile(kept.value.file, 'utf8')).toBe(BYTES)

  await store.write('bundles', DIGEST, Buffer.from(BYTES.toUpperCase()))
  const third = studio()
  const fetched = await third.registry.bundleFile(ORIGIN, RELEASE)
  expect(third.recorded.registry).toEqual([{ bundle: `${ORIGIN}@0.9.1` }])
  expect(fetched.status === 'ok' && (await readFile(fetched.value.file, 'utf8'))).toBe(BYTES)
})
