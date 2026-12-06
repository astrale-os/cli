import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { cliRuns, runCli } from './fixtures/process'

let home: string

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'astrale-identity-profile-'))
})

afterEach(async () => {
  await rm(home, { recursive: true, force: true })
})

const createdAt = '2026-01-01T00:00:00.000Z'
const alice = {
  subject: 'user_123',
  createdAt,
  source: 'idp',
  mode: 'remote',
  idp: 'workos',
  issuer: 'https://idp.example.com',
}
const robot = { subject: 'robot', createdAt, source: 'key', mode: 'local' }
const profile = { email: 'alice@example.com', name: 'Alice Example' }

describe('identity profile output', () => {
  test(
    'every identity listing carries an IdP account as `profile`, and a key identity none',
    async () => {
      // As a released `auth login` left it: the claims of the access token it was issued.
      await writeFile(
        join(home, 'identities.json'),
        JSON.stringify({
          version: 1,
          default: 'alice',
          identities: {
            alice: {
              ...alice,
              claims: {
                sub: alice.subject,
                sid: 'session-1',
                email: profile.email,
                first_name: 'Alice',
                last_name: 'Example',
              },
            },
            robot,
          },
        }),
      )
      const json = async (...args: string[]) => {
        const run = await runCli(home, [...args, '--json'])
        expect(run.exitCode).toBe(0)
        return JSON.parse(run.stdout)
      }

      expect(await json('identity', 'list')).toEqual([
        {
          name: 'alice',
          subject: alice.subject,
          source: 'idp',
          idp: 'workos',
          default: true,
          createdAt,
          profile,
        },
        { name: 'robot', subject: 'robot', source: 'key', default: false, createdAt },
      ])
      expect((await json('status')).identity).toEqual({
        name: 'alice',
        subject: alice.subject,
        source: 'idp',
        idp: 'workos',
        profile,
        session: { cached: false },
      })
      expect(await json('identity', 'whoami')).toEqual({
        name: 'alice',
        subject: alice.subject,
        profile,
      })
      expect(
        // Only IdP identities sign in: the key identity is no row of `auth status`.
        (await json('auth', 'status')).map(
          ({ name, ...row }: { name: string; profile?: unknown }) => ({
            name,
            profile: row.profile,
          }),
        ),
      ).toEqual([{ name: 'alice', profile }])
    },
    cliRuns(4),
  )
})
