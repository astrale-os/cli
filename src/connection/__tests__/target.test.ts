import { issuer } from '@astrale-os/sdk/auth'
import { describe, expect, test } from 'bun:test'

import type { AstraleConfig } from '../../lib/config'
import type { InstanceStore } from '../../lib/instance/bookmarks'

import {
  adminSessionOptions,
  resolveAdminConnectionTarget,
  resolveConnectionTarget,
} from '../target'

const config: AstraleConfig = {
  issuer: 'https://cli.example',
  admin: {
    name: 'control',
    url: 'https://admin.example/api',
    kernelIssuer: 'https://admin.example/issuer',
    domainIssuer: 'https://admin-domain.example',
  },
  telemetry: { enabled: false },
  browser: {},
}

const instances: InstanceStore = {
  active: 'staging',
  instances: {
    staging: {
      url: 'https://staging.example/api',
      issuer: 'https://identity.staging.example',
      defaultIdentity: 'alice',
      caFile: '/etc/astrale/staging-ca.pem',
    },
  },
}

describe('connection target', () => {
  /** @evidence TEST-CLI-CONNECTION-SELECTS-EXACT-TARGET */
  test('preserves URL, bookmark, active, managed, and Admin target semantics', async () => {
    expect(
      await resolveConnectionTarget({ url: 'https://direct.example/invoke' }, config, {
        instances,
      }),
    ).toEqual({
      url: 'https://direct.example/invoke',
      kernelIssuer: issuer.accept('https://direct.example/invoke'),
    })

    // The address the browser shows reaches the instance's Kernel at /api, as its audience.
    for (const url of ['https://dx3-lab.eu.astrale.ai', 'https://dx3-lab.eu.astrale.ai/api']) {
      expect(await resolveConnectionTarget({ url }, config, { instances })).toEqual({
        url: 'https://dx3-lab.eu.astrale.ai/api',
        kernelIssuer: issuer.accept('https://dx3-lab.eu.astrale.ai/api'),
      })
    }

    // A name chosen for an instance, or one of a customer's domain, reaches the Kernel behind it.
    const kernel = 'https://four-words-of-kernel.astrale.cloud/api'
    for (const url of ['https://acme.astrale.cloud', 'https://erp.acme.example']) {
      expect(
        await resolveConnectionTarget({ url }, config, {
          instances,
          kernelBehind: async () => kernel,
        }),
      ).toEqual({ url: kernel, kernelIssuer: issuer.accept(kernel) })
    }

    expect(await resolveConnectionTarget({}, config, { instances })).toEqual({
      url: 'https://staging.example/api',
      kernelIssuer: issuer.accept('https://identity.staging.example'),
      slug: 'staging',
      defaultIdentity: 'alice',
      caFile: '/etc/astrale/staging-ca.pem',
    })

    expect(
      await resolveConnectionTarget(
        { instance: 'staging', url: 'https://override.example/invoke' },
        config,
        { instances },
      ),
    ).toMatchObject({
      url: 'https://override.example/invoke',
      kernelIssuer: 'https://identity.staging.example',
      slug: 'staging',
    })

    expect(
      await resolveConnectionTarget({ instance: 'bryan' }, config, {
        instances,
        managed: async (slug) => ({
          id: 'managed-id',
          slug,
          url: `https://${slug}.eu.astrale.ai`,
          state: 'ready',
        }),
      }),
    ).toEqual({
      url: 'https://bryan.eu.astrale.ai/api',
      kernelIssuer: issuer.accept('https://bryan.eu.astrale.ai/api'),
      slug: 'bryan',
    })

    expect(await resolveConnectionTarget({ instance: 'control' }, config, { instances })).toEqual({
      url: 'https://admin.example/api',
      kernelIssuer: issuer.accept('https://admin.example/issuer'),
      domainIssuer: issuer.accept('https://admin-domain.example'),
      slug: 'control',
    })

    expect(await resolveAdminConnectionTarget({}, config, instances)).toEqual({
      url: 'https://admin.example/api',
      kernelIssuer: issuer.accept('https://admin.example/issuer'),
      domainIssuer: issuer.accept('https://admin-domain.example'),
      slug: 'control',
    })
  })

  test('an Admin session beside an instance target keeps the caller, never the target or its credential', () => {
    const options = adminSessionOptions({
      instance: 'acme-stg',
      url: 'https://acme.example/api',
      creds: 'INSTANCE-TOKEN',
      anonymous: true,
      fleet: '@fleet',
      admin: 'control',
      adminUrl: 'https://admin.example/api',
      domainIssuer: 'https://admin-domain.example',
      timeout: '10s',
      as: 'operator',
      ci: true,
    })
    expect(options).toEqual({
      admin: 'control',
      adminUrl: 'https://admin.example/api',
      domainIssuer: 'https://admin-domain.example',
      timeout: '10s',
      as: 'operator',
      ci: true,
    })
  })
})
