import { describe, expect, test } from 'bun:test'

import type { AstraleConfig } from '../config'
import type { InstanceStore } from '../instance/bookmarks'

import { AdminInstanceNotFoundError } from '../../admin/instance/model'
import { AstraleError } from '../../errors'
import { DEFAULT_CONFIG } from '../config'
import { sanitizeStore } from '../instance/bookmarks'
import { resolveInstanceTarget } from '../instance/target'

const store: InstanceStore = {
  active: 'active-bookmark',
  instances: {
    'active-bookmark': {
      url: 'https://active.example.com/api',
      issuer: 'https://active-issuer.example.com',
      defaultIdentity: 'active-id',
    },
    admin: {
      url: 'https://bookmarked-admin.example.com/api',
      issuer: 'https://bookmarked-admin-issuer.example.com',
      domainIssuer: 'https://bookmarked-admin-domain.example.com',
    },
    bryan: {
      url: 'https://bryan.eu.astrale.ai/api',
      slug: 'bryan',
      name: 'bryan',
    },
  },
}

const emptyStore: InstanceStore = {
  active: '',
  instances: {},
}

const directAdminConfig: AstraleConfig = {
  ...DEFAULT_CONFIG,
  admin: {
    name: 'admin',
    url: 'https://admin.eu.astrale.ai/api',
    kernelIssuer: 'https://admin.eu.astrale.ai/api',
    domainIssuer: 'https://admin.astrale.ai',
  },
}

const refuse = async (): Promise<never> => {
  throw new Error('the managed lookup must not run')
}
const named = (
  name: string,
  instances: InstanceStore,
  managed: Parameters<typeof resolveInstanceTarget>[1]['managed'] = refuse,
  config = DEFAULT_CONFIG,
) => resolveInstanceTarget({ source: 'name', name }, { config, instances, managed })

describe('resolveInstanceTarget', () => {
  test('a bookmark name wins over the configured Admin, which wins over managed lookup', async () => {
    expect(await named('admin', store, refuse, directAdminConfig)).toMatchObject({
      name: 'admin',
      source: 'bookmark',
      url: 'https://bookmarked-admin.example.com/api',
    })
    // `admin` alone is the slug of the hosted Admin; an Admin of one's own keeps the name it was given.
    await expect(named('admin', emptyStore, refuse, directAdminConfig)).rejects.toMatchObject({
      code: 'INSTANCE_DOMAIN_REQUIRED',
      hint: expect.stringContaining('Use admin.eu.astrale.ai.'),
    })
    const admin = { ...directAdminConfig.admin, url: 'https://admin.example.com/api' }
    const own = await named('admin', emptyStore, refuse, { ...directAdminConfig, admin })
    expect(own).toMatchObject({ source: 'admin', url: 'https://admin.example.com/api' })
    // The active instance resolves through the same named-instance path.
    expect(
      await resolveInstanceTarget(
        { source: 'active' },
        { config: DEFAULT_CONFIG, instances: store },
      ),
    ).toMatchObject({ name: 'active-bookmark', source: 'bookmark', defaultIdentity: 'active-id' })
  })

  test('the slug of a managed instance is refused, with its domain', async () => {
    const managed = async (slug: string) => ({ slug, url: `https://${slug}.eu.astrale.ai` })
    await expect(named('bryan', emptyStore, managed)).rejects.toMatchObject({
      code: 'INSTANCE_DOMAIN_REQUIRED',
      hint: expect.stringContaining('Use bryan.eu.astrale.ai.'),
    })
  })

  test('the first label of a bookmarked address is refused, with the whole address', async () => {
    const unknown = async (slug: string): Promise<never> => {
      throw new AdminInstanceNotFoundError(slug)
    }
    const label = 'grid-metal-shuffle-ramp'
    const demo = { url: `https://${label}.astrale.cloud/api`, slug: 'demo', name: 'demo' }
    const at = (instances: InstanceStore['instances'], managed = unknown) =>
      named(label, { active: 'demo', instances }, managed)

    await expect(at({ demo })).rejects.toMatchObject({
      code: 'INSTANCE_DOMAIN_REQUIRED',
      hint: expect.stringContaining(`Use ${label}.astrale.cloud.`),
    })
    // A name always wins over an address.
    const other = { url: 'https://other.eu.astrale.ai/api' }
    expect(await at({ demo, [label]: other })).toMatchObject({ name: label, url: other.url })
    // Two addresses may share their first label: the CLI never picks one.
    const chosen = { url: `https://${label}.on.astrale.cloud/api` }
    await expect(at({ demo, chosen })).rejects.toMatchObject({ code: 'INSTANCE_AMBIGUOUS' })
    // Only an Astrale address is one, and only its whole first label names it.
    const elsewhere = { url: `https://${label}.example.com/api` }
    await expect(at({ elsewhere })).rejects.toMatchObject({ code: 'INSTANCE_NOT_FOUND' })
    await expect(
      named('grid-metal', { active: 'demo', instances: { demo } }, unknown),
    ).rejects.toMatchObject({ code: 'INSTANCE_NOT_FOUND' })
  })

  /** @evidence TEST-CLI-INSTANCE-MANAGED-USER-ACTS-FOR-ITSELF */
  test('the user of a managed bookmark acts for itself unless an exact issuer is set', async () => {
    const own = await named('bryan.eu.astrale.ai', store)
    expect(own).toMatchObject({
      source: 'bookmark',
      kernelIssuer: 'https://bryan.eu.astrale.ai/api',
    })
    expect(own).not.toHaveProperty('domainIssuer')

    // The issuer a user set is exchanged at, in a labelled registry as in an unlabelled one.
    const bryan = { ...store.instances.bryan!, domainIssuer: 'https://shell-dev.example' }
    const legacy = {
      url: 'https://legacy.eu.astrale.ai/api',
      slug: 'legacy',
      name: 'legacy',
      domainIssuer: 'https://shell.astrale.ai',
    }
    const sanitized = sanitizeStore({ active: 'bryan', instances: { bryan, legacy } })
    expect(await named('bryan.eu.astrale.ai', sanitized)).toMatchObject({
      source: 'bookmark',
      domainIssuer: 'https://shell-dev.example',
    })
    expect(await named('legacy.eu.astrale.ai', sanitized)).toMatchObject({
      source: 'bookmark',
      domainIssuer: 'https://shell.astrale.ai',
    })
  })

  test.each([
    ['an Admin miss', new AdminInstanceNotFoundError('ghost'), 'INSTANCE_NOT_FOUND'],
    [
      'an Admin token exchange failure',
      new AstraleError('TOKEN_EXCHANGE_SOURCE_INVALID', 'No valid expiration.'),
      'INSTANCE_NOT_FOUND',
    ],
    [
      'an unavailable Admin inventory',
      new AstraleError('ADMIN_INVENTORY_UNAVAILABLE', 'No Admin.'),
      'INSTANCE_NOT_FOUND',
    ],
    ['any other failure', new AstraleError('PERMISSION_DENIED', 'Denied.'), 'PERMISSION_DENIED'],
  ])('a managed lookup answering %s reads as %s', async (_name, failure, code) => {
    const lookup = async (): Promise<never> => {
      throw failure
    }
    await expect(named('ghost', emptyStore, lookup)).rejects.toMatchObject({ code })
  })
})
