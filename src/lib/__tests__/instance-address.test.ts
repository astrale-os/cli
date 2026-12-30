import { describe, expect, spyOn, test } from 'bun:test'

import type { InstanceStore } from '../instance/bookmarks'

import { DEFAULT_CONFIG } from '../config'
import { newInstanceAlias, parseInstanceAddress } from '../instance/address'
import { resolveInstanceKey } from '../instance/bookmarks'
import { resolveInstanceTarget } from '../instance/target'

const KERNEL = 'https://endorse-clever-valid-regret.astrale.cloud/api'
const EMPTY: InstanceStore = { active: '', instances: {} }
const ALIASES = ['dev.app.example.com', 'acme-dev.on.astrale.cloud', 'acme-dev.astrale.cloud']

/** `-i <name>` against `instances`, where every alias leads to `KERNEL`. */
const at = (name: string, instances: InstanceStore = EMPTY) =>
  resolveInstanceTarget(
    { source: 'name', name },
    {
      config: DEFAULT_CONFIG,
      instances,
      managed: async () => ({
        slug: 'acme-dev',
        url: 'https://endorse-clever-valid-regret.astrale.cloud',
        homeUrl: 'https://dev.app.example.com',
      }),
      kernelBehind: async (address) =>
        ALIASES.includes(new URL(address).hostname) ? KERNEL : undefined,
    },
  )

describe('instance domains', () => {
  test('a domain has two labels or more; a name, a number and an IP address are none', () => {
    expect(parseInstanceAddress('space.eu.astrale.ai')).toBe('https://space.eu.astrale.ai')
    expect(parseInstanceAddress(' Dev.App.Example.com ')).toBe('https://dev.app.example.com')
    expect(parseInstanceAddress('http://localhost:3001/api')).toBe('http://localhost:3001/api')
    for (const name of ['space', 'admin', 'v1.2', '10.0.0.1', 'a..b', '-a.b', 'a_b.c', '@id', ''])
      expect(parseInstanceAddress(name)).toBeUndefined()
  })

  test('a new instance takes an alias under on.astrale.cloud, and no other domain', () => {
    expect(newInstanceAlias('acme.on.astrale.cloud')).toBe('acme')
    expect(() => newInstanceAlias('acme')).toThrow('not by "acme"')
    for (const domain of ['acme.astrale.cloud', 'app.example.com', 'a.b.on.astrale.cloud'])
      expect(() => newInstanceAlias(domain)).toThrow('cannot take the domain')
  })

  test('the permanent domain and every alias reach the same Kernel, with no warning', async () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {})
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (const domain of [new URL(KERNEL).host, KERNEL, ...ALIASES, `https://${ALIASES[0]}`])
        expect(await at(domain)).toMatchObject({ url: KERNEL, kernelIssuer: KERNEL })
      expect([...warn.mock.calls, ...error.mock.calls]).toEqual([])
    } finally {
      warn.mockRestore()
      error.mockRestore()
    }
  })

  test('a domain takes the identity of the bookmark of its instance, whatever its name', async () => {
    const instances: InstanceStore = {
      active: '',
      instances: { work: { url: KERNEL, issuer: KERNEL, defaultIdentity: 'ada' } },
    }
    for (const domain of [new URL(KERNEL).host, ...ALIASES])
      expect(await at(domain, instances)).toMatchObject({ name: 'work', defaultIdentity: 'ada' })
    expect(resolveInstanceKey(instances, new URL(KERNEL).host)).toBe('work')
  })

  test('a bookmark named after an alias never hides where that alias leads now', async () => {
    const moved = { url: 'https://former-one-two-three.astrale.cloud/api' }
    const instances = { active: '', instances: { 'acme-dev.on.astrale.cloud': moved } }
    expect(await at('acme-dev.on.astrale.cloud', instances)).toMatchObject({ url: KERNEL })
  })

  test('the Admin domain keeps its Domain issuer', async () => {
    expect(await at('admin.eu.astrale.ai')).toMatchObject({
      source: 'admin',
      domainIssuer: 'https://admin.astrale.ai',
    })
  })

  test('a slug is refused, with the domain people open', async () => {
    await expect(at('acme-dev')).rejects.toMatchObject({
      code: 'INSTANCE_DOMAIN_REQUIRED',
      hint: expect.stringContaining('Use dev.app.example.com.'),
    })
  })

  test('the slug a bookmark records is refused, never the name somebody gave it', async () => {
    const bookmark = { url: 'https://space.eu.astrale.ai/api', slug: 'space' }
    const refused = {
      code: 'INSTANCE_DOMAIN_REQUIRED',
      hint: expect.stringContaining('Use space.eu.astrale.ai.'),
    }
    for (const key of ['space', 'space.eu.astrale.ai'])
      await expect(
        at('space', { active: '', instances: { [key]: bookmark } }),
      ).rejects.toMatchObject(refused)
    const instances = { active: 'space', instances: { space: bookmark, work: bookmark } }
    expect(await at('work', instances)).toMatchObject({ url: bookmark.url })
    // An older bookmark that is active keeps working: nobody typed its slug.
    expect(
      await resolveInstanceTarget({ source: 'active' }, { config: DEFAULT_CONFIG, instances }),
    ).toMatchObject({ url: bookmark.url })
  })
})
