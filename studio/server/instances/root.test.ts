/**
 * Root is proven, never guessed: a local key-backed identity of the instance's issuer is root only
 * while the instance still publishes its key.
 */
import { afterEach, expect, setSystemTime, test } from 'bun:test'
import { calculateJwkThumbprint, exportJWK, generateKeyPair, type JWK } from 'jose'

import { installTestHost } from '../test-host'
import { currentRootOf, rootAccessOf } from './root'

/** The local identity store, as the tests set it. */
let identities: Record<string, { source?: string; issuer?: string; subject?: string }> = {}
/** What each issuer publishes; a function answers late or throws. */
let published: Record<string, JWK[] | (() => Promise<JWK[]>)> = {}
let asked = 0

installTestHost({
  instances: {
    identities: async () => Object.entries(identities).map(([name, held]) => ({ name, ...held })),
    issuerKeys: async (_url, issuer = '') => {
      asked += 1
      const keys = published[issuer]
      if (keys === undefined) throw new Error('unreachable')
      return { issuer, keys: typeof keys === 'function' ? await keys() : keys }
    },
  },
})

afterEach(() => {
  identities = {}
  published = {}
  asked = 0
  setSystemTime()
})

async function key(): Promise<{ jwk: JWK; subject: string }> {
  const { publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true })
  const jwk = await exportJWK(publicKey)
  return { jwk, subject: await calculateJwkThumbprint(jwk, 'sha256') }
}

const instance = (issuer: string) => ({ url: `${issuer}/`, issuer })

test('a key-backed identity of the issuer whose key the instance publishes is proven root', async () => {
  const issuer = 'https://proven.example.test'
  const root = await key()
  const other = await key()
  identities = {
    'test-root': { source: 'key', issuer, subject: root.subject },
    // registered with the instance: an issuer of its own, never root
    'test-member': { source: 'key', issuer: 'https://identities.example.test', subject: 'x' },
  }
  published[issuer] = [other.jwk, root.jwk]
  const access = await rootAccessOf([instance(issuer)])
  expect(access.get(issuer)).toEqual({ status: 'proven', identity: 'test-root' })
})

test('a key the instance no longer publishes is not root, whatever its name', async () => {
  const issuer = 'https://rotated.example.test'
  const root = await key()
  identities = { 'root-of-rotated': { source: 'key', issuer, subject: root.subject } }
  published[issuer] = [(await key()).jwk]
  expect((await rootAccessOf([instance(issuer)])).get(issuer)).toEqual({
    status: 'unproven',
    reason: 'The instance no longer publishes this root key.',
  })
})

test('an instance that does not answer leaves its root unproven, not proven', async () => {
  const issuer = 'https://silent.example.test'
  identities = { 'test-root': { source: 'key', issuer, subject: 'unchecked' } }
  expect((await rootAccessOf([instance(issuer)])).get(issuer)).toMatchObject({
    status: 'unproven',
    reason: 'The instance did not answer: its root key cannot be checked.',
  })
})

test('no key-backed identity of the issuer is no root; an instance with no issuer is not judged', async () => {
  const issuer = 'https://none.example.test'
  identities = {
    // not a key: a password or a session identity holds no signing key
    'test-session': { source: 'session', issuer, subject: 'x' },
  }
  const access = await rootAccessOf([
    instance(issuer),
    { url: 'https://x.example.test', issuer: null },
  ])
  expect(access.get(issuer)).toEqual({ status: 'none' })
  expect(access.size).toBe(1)
  expect(asked).toBe(0)
})

test('a listing waits on a slow proof only so long; it lands for the next reader', async () => {
  const issuer = 'https://slow.example.test'
  const root = await key()
  identities = { 'test-root': { source: 'key', issuer, subject: root.subject } }
  let answer!: (keys: JWK[]) => void
  published[issuer] = () => new Promise<JWK[]>((resolve) => (answer = resolve))
  const listed = await rootAccessOf([instance(issuer)], 10)
  expect(listed.get(issuer)).toEqual({
    status: 'unproven',
    reason: 'The instance did not answer in time: its root key is not checked yet.',
  })
  answer([root.jwk])
  expect((await rootAccessOf([instance(issuer)])).get(issuer)).toEqual({
    status: 'proven',
    identity: 'test-root',
  })
})

test('acting as root takes no proof older than a minute', async () => {
  const issuer = 'https://acting.example.test'
  const root = await key()
  identities = { 'test-root': { source: 'key', issuer, subject: root.subject } }
  published[issuer] = [root.jwk]
  const start = new Date('2026-12-01T10:00:00Z')
  setSystemTime(start)
  expect(await currentRootOf(instance(issuer))).toEqual({ status: 'proven', identity: 'test-root' })
  expect(asked).toBe(1)
  // within the minute, the proof stands
  setSystemTime(new Date(start.getTime() + 30_000))
  await currentRootOf(instance(issuer))
  expect(asked).toBe(1)
  // the key rotated, and a minute passed: the stale proof is not served, the new answer is
  published[issuer] = [(await key()).jwk]
  setSystemTime(new Date(start.getTime() + 61_000))
  expect(await currentRootOf(instance(issuer))).toMatchObject({ status: 'unproven' })
  expect(asked).toBe(2)
  // and an identity store with no key of the issuer is no root at all, without asking
  identities = {}
  expect(await currentRootOf(instance(issuer))).toEqual({ status: 'none' })
  expect(asked).toBe(2)
})
