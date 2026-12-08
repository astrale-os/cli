import { expect, test } from 'bun:test'

import { installTestHost } from '../test-host'
import { sealedRelease } from '../test-release'
import { callableKeyOf, readRelease, releaseFactsOf } from './release'

const PAYMENTS = 'payments.test'
const URL = 'https://payments.deployments.test'

test('a release reads as its own bound callables, served Views, routes, scopes and Roles, keyed as Studio keys them', () => {
  const release = sealedRelease({
    origin: PAYMENTS,
    url: URL,
    callables: [`${PAYMENTS}:class.Payout.method.settle`, `${PAYMENTS}:function.payoutsDue`],
    views: [`${PAYMENTS}:view.payouts`],
    routes: [
      {
        name: 'settle-hook',
        callable: `${PAYMENTS}:class.Payout.method.settle`,
        href: `${URL}/hooks/settle`,
        method: 'POST',
      },
    ],
    scopes: [
      {
        on: { origin: 'kernel.astrale.ai', kind: 'class', name: 'Identity' },
        operations: ['read'],
      },
      { on: `ledger.test:class.Account.method.credit`, operations: ['call'] },
      { on: `ledger.test:function.balance`, operations: ['call'] },
    ],
    roles: [
      {
        role: { origin: 'kernel.astrale.ai', kind: 'core', name: 'reader' },
        members: [{ origin: PAYMENTS, kind: 'core', name: 'clerk' }],
      },
      {
        role: { origin: PAYMENTS, kind: 'core', name: 'clerk' },
        members: [{ kind: 'domain' }],
        granters: [{ origin: PAYMENTS, kind: 'core', name: 'treasurer' }],
      },
    ],
  })
  expect(
    releaseFactsOf(PAYMENTS, {
      bindings: release.bindings,
      capabilities: release.requirements.capabilities,
      routes: release.routes,
    }),
  ).toEqual({
    implemented: ['Payout.settle', 'payoutsDue'],
    views: [{ name: 'payouts', href: `${URL}/ui/payouts` }],
    routes: [
      {
        name: 'settle-hook',
        method: 'POST',
        href: `${URL}/hooks/settle`,
        callable: 'Payout.settle',
      },
    ],
    scopes: [
      {
        kind: 'class',
        class: { origin: 'kernel.astrale.ai', name: 'Identity' },
        operations: ['read'],
      },
      { kind: 'call', callable: 'ledger.test:class.Account.credit' },
      { kind: 'call', callable: 'ledger.test:function.balance' },
    ],
    roles: [
      {
        role: { origin: 'kernel.astrale.ai', name: 'reader' },
        members: [{ kind: 'node', origin: PAYMENTS, name: 'clerk' }],
        granters: [],
      },
      {
        role: { origin: PAYMENTS, name: 'clerk' },
        members: [{ kind: 'domain' }],
        granters: [{ kind: 'node', origin: PAYMENTS, name: 'treasurer' }],
      },
    ],
  })
})

test('an instance’s record of a release holds no routes, and a release published before Roles reads its scopes all the same, with no Roles', () => {
  const facts = releaseFactsOf(PAYMENTS, {
    bindings: { callables: [], views: [] },
    capabilities: {
      functions: [`${PAYMENTS}:function.payoutsDue`],
      classes: [
        {
          class: { origin: 'crm.test', kind: 'class', name: 'Customer' },
          operations: ['read', 'update'],
        },
      ],
    } as never,
  })
  expect(facts).toEqual({
    implemented: [],
    views: [],
    scopes: [
      { kind: 'call', callable: 'payoutsDue' },
      {
        kind: 'class',
        class: { origin: 'crm.test', name: 'Customer' },
        operations: ['read', 'update'],
      },
    ],
    roles: [],
  })
  expect('routes' in facts).toBe(false)
})

test('a callable of another Domain keeps its origin', () => {
  expect(callableKeyOf(PAYMENTS, `${PAYMENTS}:class.Payout.method.settle`)).toBe('Payout.settle')
  expect(callableKeyOf(PAYMENTS, 'crm.test:class.Customer.method.merge')).toBe(
    'crm.test:class.Customer.merge',
  )
  expect(callableKeyOf(PAYMENTS, 'crm.test:function.find')).toBe('crm.test:function.find')
})

test('a release is what the host admits; a refusal is read again only when the deployment could not answer now', async () => {
  const release = sealedRelease({
    origin: PAYMENTS,
    url: URL,
    callables: [`${PAYMENTS}:function.payoutsDue`],
  })
  const busy = new Error('The deployment cannot answer now.')
  const gone = new Error('The deployment serves no release.')
  const asked: unknown[] = []
  installTestHost({
    releases: {
      published: async (reader, place) => {
        asked.push({ reader, place })
        if (place.releaseDigest === release.digest) return release
        throw place.url === URL ? busy : gone
      },
      retryable: (error) => error === busy,
    },
  })
  const reader = { fetch: async () => new Response(), timeoutMs: 1_000 }
  const other = `sha256:${'0'.repeat(64)}`

  expect(await readRelease(reader, { url: URL, releaseDigest: release.digest })).toEqual({
    release,
  })
  expect(asked).toEqual([{ reader, place: { url: URL, releaseDigest: release.digest } }])
  expect(await readRelease(reader, { url: URL, releaseDigest: other })).toEqual({
    failed: 'retry',
    message: busy.message,
  })
  expect(await readRelease(reader, { url: 'https://gone.test', releaseDigest: other })).toEqual({
    failed: 'none',
    message: gone.message,
  })
})
