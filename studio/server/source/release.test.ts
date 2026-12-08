import { encode, url as releaseUrl } from '@astrale-os/sdk/release'
import { expect, test } from 'bun:test'

import { sealedRelease } from '../../../src/admin/registry/__tests__/fake-admin'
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

function serving(answers: Record<string, () => Response | Promise<Response>>) {
  const asked: string[] = []
  return {
    asked,
    reader: {
      fetch: async (location: string) => {
        asked.push(location)
        const answer = answers[location]
        return answer ? answer() : new Response('not found', { status: 404 })
      },
      timeoutMs: 1_000,
    },
  }
}

test('a deployment’s release is admitted only under the digest its Publication names', async () => {
  const release = sealedRelease({
    origin: PAYMENTS,
    url: URL,
    callables: [`${PAYMENTS}:function.payoutsDue`],
  })
  const { reader, asked } = serving({
    [releaseUrl(URL)]: () => new Response(new TextDecoder().decode(encode(release))),
  })
  const read = await readRelease(reader, { url: URL, releaseDigest: release.digest })
  expect('release' in read && read.release.digest).toBe(release.digest)
  expect(asked).toEqual([`${URL}/.well-known/astrale/release.json`])

  const other = await readRelease(reader, { url: URL, releaseDigest: `sha256:${'0'.repeat(64)}` })
  expect(other).toMatchObject({ failed: 'none' })
})

test('a deployment that cannot answer now is read again later; one that serves no release never will', async () => {
  const { reader } = serving({
    [releaseUrl(URL)]: () => new Response('busy', { status: 503 }),
  })
  expect(
    await readRelease(reader, { url: URL, releaseDigest: `sha256:${'0'.repeat(64)}` }),
  ).toMatchObject({
    failed: 'retry',
  })
  expect(
    await readRelease(reader, {
      url: 'https://gone.test',
      releaseDigest: `sha256:${'0'.repeat(64)}`,
    }),
  ).toMatchObject({ failed: 'none' })
})
