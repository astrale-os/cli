import { describe, expect, test } from 'bun:test'

import type { AstraleConfig } from '../../../lib/config'

import { registrySessionOptions, type RegistryIdentityOptions } from '../registry-identity'

const ADMIN_KERNEL = 'https://admin.example/issuer'

const config: AstraleConfig = {
  issuer: 'https://cli.example',
  admin: {
    name: 'control',
    url: 'https://admin.example/api',
    kernelIssuer: ADMIN_KERNEL,
    domainIssuer: 'https://admin-domain.example',
  },
  telemetry: { enabled: false },
  browser: {},
}

const identity = (over: object) => ({ subject: 'subject', createdAt: '2026-12-30', ...over })
const identities = {
  default: 'marie',
  identities: {
    marie: identity({ source: 'idp', issuer: 'https://idp.example' }),
    paul: identity({ source: 'idp', issuer: 'https://idp.example' }),
    bot: identity({ source: 'key' }),
    'acme-root': identity({ source: 'key', issuer: 'https://acme.example/api' }),
    'admin-root': identity({ source: 'key', issuer: ADMIN_KERNEL }),
    known: identity({
      source: 'key',
      issuer: 'https://other.example',
      registrations: { [ADMIN_KERNEL]: {} },
    }),
  },
} as never

async function read(options: RegistryIdentityOptions) {
  const notes: string[] = []
  const session = await registrySessionOptions(options, {
    config: async () => config,
    identities: async () => identities,
    defaultIdentity: async () => ({ name: 'marie' }),
    instances: { active: '', instances: {} },
    note: (line) => void notes.push(line),
  })
  return { session, notes }
}

describe('the identity that reads the registry for an install', () => {
  test('an instance Root installs, the default account reads, and the CLI names it', async () => {
    const { session, notes } = await read({ instance: 'acme.example', as: 'acme-root' })
    expect(session).toEqual({ as: 'marie' })
    expect(notes).toHaveLength(1)
    expect(notes[0]).toContain('read as marie')
    expect(notes[0]).toContain('acme-root')
  })

  test.each(['paul', 'bot', 'admin-root', 'known', 'absent'])(
    '%s reads as itself: no account stands in for another',
    async (as) => {
      expect(await read({ as })).toEqual({ session: { as }, notes: [] })
    },
  )

  test('--registry-as names the reader, whoever installs', async () => {
    for (const as of ['acme-root', 'marie', undefined]) {
      const { session, notes } = await read({ registryAs: 'paul', ...(as ? { as } : {}) })
      expect(session).toEqual({ as: 'paul' })
      expect(notes).toEqual([])
    }
  })

  test('without --as the Admin session chooses, and never gets the credential of the target', async () => {
    expect(await read({ url: 'https://acme.example', creds: 'secret' })).toEqual({
      session: {},
      notes: [],
    })
  })
})
