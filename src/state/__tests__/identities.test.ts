import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  IDENTITY_STORE_VERSION,
  IdentityStateError,
  profileFromClaims,
  readIdentityStore,
  updateIdentityStore,
  type IdentityStore,
} from '../identities'

let directory: string
let path: string

const legacy = JSON.stringify(
  {
    default: 'manager',
    identities: {
      manager: {
        subject: 'manager',
        createdAt: '2024-01-01T00:00:00.000Z',
        source: 'key',
        mode: 'local',
      },
    },
  },
  null,
  2,
)

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'astrale-identity-state-'))
  path = join(directory, 'identities.json')
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('identity state', () => {
  /** @evidence TEST-CLI-STATE-IDENTITY-READ-SAFE */
  test('reads missing, legacy, and current state without writing', async () => {
    const missing = await readIdentityStore({
      path,
      now: () => new Date('2025-01-01T00:00:00.000Z'),
    })
    expect(missing).toEqual({ default: '', identities: {} })
    await expect(readFile(path, 'utf-8')).rejects.toThrow()

    const current = `${JSON.stringify({ version: IDENTITY_STORE_VERSION, ...missing })}\n`
    await writeFile(path, current)
    expect((await readIdentityStore({ path })).identities).toEqual({})
    expect(await readFile(path, 'utf-8')).toBe(current)
  })

  /** @evidence TEST-CLI-STATE-IDENTITY-FAILS-CLOSED */
  test('rejects malformed and unsupported state without replacing it', async () => {
    for (const raw of [
      '{',
      legacy,
      JSON.stringify({ version: 2, default: 'manager', identities: {} }),
    ]) {
      await writeFile(path, raw)
      const error = await readIdentityStore({ path }).catch((caught) => caught)
      expect(error).toBeInstanceOf(IdentityStateError)
      expect((error as IdentityStateError).code).toBe(
        raw === '{' ? 'IDENTITY_STATE_INVALID' : 'IDENTITY_STATE_VERSION_UNSUPPORTED',
      )
      expect(await readFile(path, 'utf-8')).toBe(raw)
    }
  })

  /** @evidence TEST-CLI-STATE-IDENTITY-UNVERSIONED-REFUSED */
  test('rejects unversioned mutations before running a transition or changing retained bytes', async () => {
    await writeFile(path, legacy, { mode: 0o600 })
    let invoked = false
    await expect(
      updateIdentityStore(
        (current) => {
          invoked = true
          return { next: current, value: undefined }
        },
        { path },
      ),
    ).rejects.toThrow(/Rename this file.*Keep the keys directory unchanged/)
    expect(invoked).toBe(false)
    expect(await readFile(path, 'utf-8')).toBe(legacy)
    expect((await stat(path)).mode & 0o777).toBe(0o600)
    await expect(readFile(`${path}.lock`, 'utf-8')).rejects.toThrow()
    await expect(readFile(`${path}.v0.bak`, 'utf-8')).rejects.toThrow()
  })

  /** @evidence TEST-CLI-STATE-IDENTITY-CONCURRENT */
  test('retains concurrent selection and registration from separate processes', async () => {
    const alice = {
      subject: 'alice',
      createdAt: '2025-01-01T00:00:00.000Z',
      source: 'key' as const,
      mode: 'local' as const,
    }
    const bob = { ...alice, subject: 'bob' }
    await writeFile(
      path,
      JSON.stringify({
        version: IDENTITY_STORE_VERSION,
        default: 'manager',
        identities: {
          manager: { ...alice, subject: 'manager' },
          alice,
          bob,
        },
      }),
    )
    const fixture = join(import.meta.dir, 'fixtures', 'identity-transition.ts')
    const commands = [
      ['default', 'alice'],
      ...Array.from({ length: 8 }, (_, index) => ['registration', 'bob', `instance-${index}`]),
    ]
    const processes = commands.map((args) =>
      Bun.spawn({
        cmd: ['bun', fixture, ...args],
        env: { ...process.env, ASTRALE_HOME: directory },
        stdout: 'pipe',
        stderr: 'pipe',
      }),
    )
    const outcomes = await Promise.all(
      processes.map(async (process) => ({
        code: await process.exited,
        stderr: await new Response(process.stderr).text(),
      })),
    )
    expect(outcomes).toEqual(outcomes.map(() => ({ code: 0, stderr: '' })))

    const store: IdentityStore = await readIdentityStore({ path })
    expect(store.default).toBe('alice')
    expect(Object.keys(store.identities.bob.registrations ?? {})).toHaveLength(8)
    await expect(readFile(`${path}.lock`, 'utf-8')).rejects.toThrow()
  })

  /** @evidence TEST-CLI-STATE-IDENTITY-PROFILE */
  test('keeps an IdP profile in the V1 claims slot and reads one from the token claims a released login kept', async () => {
    const createdAt = '2025-01-01T00:00:00.000Z'
    const robot = { subject: 'robot', createdAt, source: 'key', mode: 'local' }
    const alice = {
      subject: 'user_123',
      createdAt,
      source: 'idp',
      mode: 'remote',
      idp: 'workos',
      issuer: 'https://idp.example.com',
    }
    // A released `auth login` recorded the claims of its access token, profile and session alike.
    const released = JSON.stringify({
      version: IDENTITY_STORE_VERSION,
      default: 'alice',
      identities: {
        alice: {
          ...alice,
          claims: {
            iss: alice.issuer,
            sub: alice.subject,
            sid: 'session-1',
            org_id: 'org_1',
            exp: 1_893_456_000,
            email: 'alice@example.com',
            first_name: 'Alice',
            last_name: 'Example',
          },
        },
        robot,
      },
    })
    await writeFile(path, released)

    const store = await readIdentityStore({ path })
    expect(store.identities).toEqual({
      alice: { ...alice, profile: { email: 'alice@example.com', name: 'Alice Example' } },
      robot,
    } as IdentityStore['identities'])
    expect(await readFile(path, 'utf-8')).toBe(released)

    await updateIdentityStore(
      (current) => ({ next: { ...current, default: 'robot' }, value: undefined }),
      { path },
    )
    // Released CLIs refuse any entry member they do not know, but admit and rewrite every `claims`
    // record: the profile lives there, under its OIDC claim names, and nothing else does.
    expect(JSON.parse(await readFile(path, 'utf-8'))).toEqual({
      version: IDENTITY_STORE_VERSION,
      default: 'robot',
      identities: {
        alice: { ...alice, claims: { email: 'alice@example.com', name: 'Alice Example' } },
        robot,
      },
    })
  })

  test('reads a profile from OIDC and WorkOS claims, and nothing from blank or foreign values', () => {
    expect(profileFromClaims({ email: ' a@example.com ', name: 'Ada Lovelace' })).toEqual({
      email: 'a@example.com',
      name: 'Ada Lovelace',
    })
    expect(profileFromClaims({ given_name: 'Ada', family_name: 'Lovelace' })).toEqual({
      name: 'Ada Lovelace',
    })
    expect(profileFromClaims({ object: 'user', first_name: 'Ada', last_name: null })).toEqual({
      name: 'Ada',
    })
    for (const claims of [undefined, null, 'a@example.com', {}, { email: ' ', name: 42 }]) {
      expect(profileFromClaims(claims)).toBeUndefined()
    }
    // An inherited member is not a claim.
    expect(profileFromClaims(Object.create({ email: 'a@example.com' }))).toBeUndefined()
  })
})
