import { afterEach, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createDiskStore, createShelf } from './disk-store'

const roots: string[] = []
afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true })
})

function root(): string {
  const directory = mkdtempSync(join(tmpdir(), 'studio-disk-store-'))
  roots.push(directory)
  return directory
}

const text = (bytes: Uint8Array | undefined) =>
  bytes === undefined ? undefined : Buffer.from(bytes).toString('utf8')
const fileOf = (shelf: string, key: string) =>
  join(shelf, createHash('sha256').update(key).digest('hex'))

test('a fact is read back whole and by its own key; any other file reads as absent', async () => {
  const at = root()
  const store = createDiskStore({ root: at, bound: 1 << 20 })
  await store.write('facts', 'a', Buffer.from('alpha'))
  await store.write('facts', 'b', Buffer.from('beta'))
  expect(text(await store.read('facts', 'a'))).toBe('alpha')
  expect(await store.read('facts', 'c')).toBeUndefined()
  expect(await store.read('other', 'a')).toBeUndefined()

  // the file of `b` now holds the fact of `a`: it is not the one asked for
  copyFileSync(join(at, fileOf('facts', 'a')), join(at, fileOf('facts', 'b')))
  expect(await store.read('facts', 'b')).toBeUndefined()
  // a file cut short within its key
  truncateSync(join(at, fileOf('facts', 'a')), 2)
  expect(await store.read('facts', 'a')).toBeUndefined()

  // a write that fails keeps nothing, and does not throw
  const file = join(at, 'a-file')
  writeFileSync(file, '')
  const unwritable = createDiskStore({ root: join(file, 'store'), bound: 1 << 20 })
  await unwritable.write('facts', 'a', Buffer.from('alpha'))
  expect(await unwritable.read('facts', 'a')).toBeUndefined()
})

test('past its bound, the least recently used facts are dropped, with what stopped writers left', async () => {
  const at = root()
  let later = 0
  const store = createDiskStore({ root: at, bound: 1000, now: () => Date.now() + later })
  // each fact is 300 bytes with its key line
  const payload = Buffer.alloc(296, 1)
  mkdirSync(join(at, 'facts'))
  const stale = join(at, 'facts', '.stale.partial')
  const recent = join(at, 'facts', '.recent.partial')
  writeFileSync(stale, '"x"\n')
  writeFileSync(recent, '"x"\n')
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60_000)
  utimesSync(stale, twoHoursAgo, twoHoursAgo)

  for (const key of ['a', 'b', 'c']) await store.write('facts', key, payload)
  later = 60_000
  // a read marks `a` as just used
  expect(await store.read('facts', 'a')).toHaveLength(296)
  await store.write('facts', 'd', payload)

  const kept = await Promise.all(
    ['a', 'b', 'c', 'd'].map(async (key) => (await store.read('facts', key)) !== undefined),
  )
  expect(kept).toEqual([true, false, false, true])
  expect(readdirSync(join(at, 'facts')).filter((name) => name.endsWith('.partial'))).toEqual([
    '.recent.partial',
  ])
})

test('a shelf reads back what its kind decodes, in this process or another', async () => {
  const store = createDiskStore({ root: root(), bound: 1 << 20 })
  const kind = {
    memory: 1,
    decode: (document: unknown) =>
      typeof (document as { n?: unknown } | null)?.n === 'number'
        ? (document as { n: number })
        : undefined,
  }
  const shelf = createShelf(store, 'numbers', kind)
  await shelf.put('one', { n: 1 })
  expect(await shelf.get('one')).toEqual({ n: 1 })
  expect(await createShelf(store, 'numbers', kind).get('one')).toEqual({ n: 1 })

  await store.write('numbers', 'word', Buffer.from('{"n":"one"}'))
  await store.write('numbers', 'torn', Buffer.from('{"n":'))
  expect(await shelf.get('word')).toBeUndefined()
  expect(await shelf.get('torn')).toBeUndefined()
})
