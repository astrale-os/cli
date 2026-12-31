import type { Node } from '@astrale-os/sdk/graph/node'

import { ClassKey } from '@astrale-os/sdk/graph/class'
import { NodeId } from '@astrale-os/sdk/graph/node'
import { normalizeProperties } from '@astrale-os/sdk/graph/properties'
import { describe, expect, mock, test } from 'bun:test'

import type { AdminGraphQueryApi } from '../../graph'

import { adminSession, nodeListAnswer } from '../../__tests__/fixture'
import { AdminContract } from '../../contract'
import { connectAdminInstances } from '../client'

const INSTANCE = '@instance-node::admin.astrale.ai:class.Instance.method'
const FLEET = '@customer-fleet::admin.astrale.ai:class.Fleet.method'
const LIST = '/:admin.astrale.ai:class.Instance:list'
const CREATED_AT = '2026-08-12T00:00:00.000Z'
const INVITATION = {
  id: '@invitation-node',
  email: 'person@example.com',
  state: 'pending',
  access: 'member',
  instance: '@instance-node',
  createdAt: CREATED_AT,
} as const

/** A generated operation id of one kind: fresh per request, never a constant. */
const generated = (kind: string) =>
  expect.stringMatching(new RegExp(`^cli\\.instance\\.${kind}\\.[0-9a-f-]{36}$`, 'u'))

/** An Admin whose graph holds `instances` and whose Methods answer `invoke`. */
function admin(
  input: {
    fleet?: string | null
    instances?: readonly Node[]
    invoke?: (target: string, input: unknown) => unknown
    administers?: boolean
  } = {},
) {
  const calls: Array<{ target: string; value: unknown }> = []
  const remote = adminSession((target, value) => {
    calls.push({ target, value })
    if (target === LIST && input.invoke === undefined) {
      return (input.instances ?? []).map(summary)
    }
    return input.invoke?.(target, value)
  })
  const can = mock(async (_check: unknown) => input.administers === true)
  Object.defineProperty(remote.session, 'auth', { value: { can } })
  const query = mock(async (_document: unknown, _options: unknown) =>
    nodeListAnswer(input.instances ?? []),
  )
  return {
    calls,
    query,
    can,
    connect: () =>
      connectAdminInstances({
        session: remote.session,
        graph: { query } as unknown as AdminGraphQueryApi,
        ...(input.fleet === null ? {} : { fleet: input.fleet ?? '@customer-fleet' }),
        kernelBehind: async (address) =>
          address === 'https://demo.example.com' ? 'https://demo.eu.astrale.ai/api' : undefined,
      }),
  }
}

describe('Admin Instance adapter', () => {
  test('lists in the selected Fleet, and creates and replays in the exact Fleet named', async () => {
    const created = { ...summary(instance()), fleetId: '@customer-fleet' }
    const elsewhere = { ...summary(instance()), id: '@elsewhere', fleetId: '@other-fleet' }
    const fixture = admin({
      invoke: (target) => (target === LIST ? [created, elsewhere] : created),
    })
    const api = await fixture.connect()
    await expect(api.list({ includeRetired: true })).resolves.toEqual([
      {
        id: '@instance-node',
        fleetId: '@customer-fleet',
        slug: 'demo',
        url: 'https://demo.eu.astrale.ai',
        state: 'ready',
        createdAt: CREATED_AT,
        updatedAt: CREATED_AT,
      },
    ])
    await api.createInFleet('@customer-fleet', 'demo')
    await api.createInFleet('@customer-fleet', 'demo', 'cli.instance.create.retained')
    await api.createInFleet('@customer-fleet', 'demo', 'cli.instance.create.placed', '@customer')
    expect(fixture.can).not.toHaveBeenCalled()
    expect(fixture.calls).toEqual([
      { target: LIST, value: { includeRetired: true } },
      {
        target: `${FLEET}.createInstance`,
        value: { operationId: generated('create'), slug: 'demo' },
      },
      {
        target: `${FLEET}.createInstance`,
        value: { operationId: 'cli.instance.create.retained', slug: 'demo' },
      },
      {
        target: `${FLEET}.createInstance`,
        value: {
          operationId: 'cli.instance.create.placed',
          slug: 'demo',
          organization: '@customer',
        },
      },
    ])
    expect(fixture.query).not.toHaveBeenCalled()
  })

  test('creates and replays on an Organization, on the place chosen when there is one', async () => {
    const fixture = admin({ fleet: null, invoke: () => summary(instance()) })
    const api = await fixture.connect()
    await api.create({ organization: '@acme' }, 'demo')
    await api.create({ organization: '@acme', on: '@eu-1' }, 'demo', 'cli.instance.create.retained')
    const target = '@acme::admin.astrale.ai:class.Organization.method.createInstance'
    expect(fixture.calls).toEqual([
      { target, value: { operationId: generated('create'), slug: 'demo' } },
      {
        target,
        value: { operationId: 'cli.instance.create.retained', slug: 'demo', on: '@eu-1' },
      },
    ])
  })

  test('lists every Fleet without a selection, asking no Fleet decision', async () => {
    const shared = { ...summary(instance()), fleetId: '@neighbour-fleet' }
    const fixture = admin({ fleet: null, invoke: () => [shared] })
    const api = await fixture.connect()
    await expect(api.list()).resolves.toMatchObject([
      { id: '@instance-node', fleetId: '@neighbour-fleet' },
    ])
    expect(fixture.calls).toEqual([{ target: LIST, value: {} }])
    expect(fixture.can).not.toHaveBeenCalled()
    expect(fixture.query).not.toHaveBeenCalled()
  })

  test("adds the selected Fleet's whole inventory for its administrator, keeping its own entries", async () => {
    const own = { ...summary(instance()), fleetId: '@customer-fleet', operationId: 'create-demo' }
    const central = Object.freeze({
      ...instance(),
      id: NodeId('central'),
      props: normalizeProperties({
        ...instance().props,
        [AdminContract.properties.instance.slug]: 'admin',
      }),
    })
    const fixture = admin({
      administers: true,
      instances: [central, instance()],
      invoke: () => [own],
    })
    const api = await fixture.connect()
    const listed = await api.inventory()
    expect(listed.map(({ id, slug, operationId }) => [id, slug, operationId])).toEqual([
      ['@central', 'admin', undefined],
      ['@instance-node', 'demo', 'create-demo'],
    ])
    expect(listed.every(({ fleetId }) => fleetId === '@customer-fleet')).toBe(true)
    expect(fixture.can).toHaveBeenCalledWith({
      policy: AdminContract.policies.administerFleet,
      object: 'customer-fleet',
    })
    expect(fixture.query).toHaveBeenCalledTimes(1)
  })

  test("keeps creation and selection on the caller's own Instances, even for an administrator", async () => {
    const own = { ...summary(instance()), fleetId: '@customer-fleet', operationId: 'create-demo' }
    const others = Object.freeze({ ...instance(), id: NodeId('others') })
    const fixture = admin({ administers: true, instances: [others], invoke: () => [own] })
    const api = await fixture.connect()
    await expect(api.list()).resolves.toMatchObject([
      { id: '@instance-node', operationId: 'create-demo' },
    ])
    expect(fixture.can).not.toHaveBeenCalled()
    expect(fixture.query).not.toHaveBeenCalled()
  })

  test('selects a Fleet given by another path through its id', async () => {
    const mine = { ...summary(instance()), fleetId: '@customer-fleet' }
    const elsewhere = { ...summary(instance()), id: '@elsewhere', fleetId: '@other-fleet' }
    const fleet = Object.freeze({ ...instance(), id: NodeId('customer-fleet') })
    const fixture = admin({
      fleet: '/:admin.astrale.ai',
      instances: [fleet],
      invoke: () => [mine, elsewhere],
    })
    const api = await fixture.connect()
    await expect(api.list()).resolves.toMatchObject([{ id: '@instance-node' }])
    expect(fixture.query).toHaveBeenCalledTimes(1)
  })

  test('refuses a Fleet that is no Node path before any I/O', async () => {
    for (const fleet of ['astrale', '']) {
      const fixture = admin({ fleet })
      await expect(fixture.connect()).rejects.toThrow()
      expect(fixture.calls).toEqual([])
    }
  })

  test('resolves a domain or a Node id to the exact Instance receiver of each Method', async () => {
    const node = instance()
    const fixture = admin({
      instances: [node],
      invoke: (target) => ({
        ...summary(node),
        state: target.endsWith('.delete') ? 'deleted' : 'ready',
        release: { version: '1.0.0-beta.92', digest: 'sha256:test' },
      }),
    })
    const api = await fixture.connect()
    await expect(api.status('demo.eu.astrale.ai')).resolves.toMatchObject({
      state: 'ready',
      release: '1.0.0-beta.92',
    })
    await expect(api.delete('@instance-node')).resolves.toMatchObject({ state: 'deleted' })
    expect(fixture.query.mock.calls.map(([document]) => document)).toMatchObject([
      {
        list: {
          nodes: ['admin.astrale.ai:class.Instance'],
          where: { op: 'eq', value: 'https://demo.eu.astrale.ai/api' },
        },
      },
      { list: { nodes: [{ path: '@instance-node' }], where: { op: 'isExactly' } } },
    ])
    expect(fixture.calls).toEqual([
      { target: `${INSTANCE}.status`, value: { operationId: generated('status') } },
      { target: `${INSTANCE}.delete`, value: { operationId: generated('delete') } },
    ])
  })

  test('reads an Instance that records no slug, by the domain people open', async () => {
    const { [AdminContract.properties.instance.slug]: _slug, ...props } = instance().props
    const known = async (more: object) => {
      const node = { ...instance(), props: normalizeProperties({ ...props, ...more }) }
      return (await admin({ instances: [node] }).connect()).require('@instance-node')
    }
    expect(await known({})).toMatchObject({ slug: 'demo' })
    expect(
      await known({ [AdminContract.properties.instance.homeUrl]: 'https://acme.on.astrale.cloud' }),
    ).toMatchObject({ slug: 'acme', url: 'https://demo.eu.astrale.ai' })
  })

  test('deletes and reads an Instance that records no slug, by its domain', async () => {
    const { [AdminContract.properties.instance.slug]: _slug, ...props } = instance().props
    const node = { ...instance(), props: normalizeProperties(props) }
    const fixture = admin({ instances: [node], invoke: () => summary(instance()) })
    const api = await fixture.connect()
    await expect(api.status('demo.eu.astrale.ai')).resolves.toMatchObject({ slug: 'demo' })
    await expect(api.delete('demo.eu.astrale.ai')).resolves.toMatchObject({ slug: 'demo' })
    expect(fixture.calls.map(({ target }) => target)).toEqual([
      `${INSTANCE}.status`,
      `${INSTANCE}.delete`,
    ])
  })

  test('refuses the slug of an Instance, with its domain', async () => {
    const api = await admin({ instances: [instance()] }).connect()
    await expect(api.status('demo')).rejects.toMatchObject({
      code: 'INSTANCE_DOMAIN_REQUIRED',
      hint: expect.stringContaining('Use demo.eu.astrale.ai.'),
    })
  })

  test('refuses the chosen name of an Instance that records no slug, with its domain', async () => {
    const { slug, homeUrl } = AdminContract.properties.instance
    const { [slug]: _slug, ...props } = instance().props
    const acme = 'https://acme.on.astrale.cloud'
    const node = { ...instance(), props: normalizeProperties({ ...props, [homeUrl]: acme }) }
    const fixture = admin({ instances: [node] })
    const api = await fixture.connect()
    await expect(api.status('acme')).rejects.toMatchObject({
      code: 'INSTANCE_DOMAIN_REQUIRED',
      hint: expect.stringContaining('Use acme.on.astrale.cloud.'),
    })
    expect(fixture.query.mock.calls[0]?.[0]).toMatchObject({
      list: {
        where: {
          op: 'or',
          operands: [
            { op: 'eq', property: slug, value: 'acme' },
            { op: 'in', property: homeUrl, values: [acme, 'https://acme.astrale.cloud'] },
          ],
        },
      },
    })
  })

  test('finds an Instance by its permanent domain or an alias, through its Kernel issuer', async () => {
    const node = instance()
    const fixture = admin({ instances: [node], invoke: () => summary(node) })
    const api = await fixture.connect()
    for (const domain of ['demo.eu.astrale.ai', 'https://demo.eu.astrale.ai', 'demo.example.com'])
      await expect(api.status(domain)).resolves.toMatchObject({ id: '@instance-node' })
    const where = {
      op: 'eq',
      property: AdminContract.properties.instance.issuer,
      value: 'https://demo.eu.astrale.ai/api',
    }
    expect(fixture.query.mock.calls.map(([document]) => document)).toMatchObject(
      Array(3).fill({ list: { where } }),
    )
  })

  test('retries a terminal deletion through its Node id with a fresh operation id', async () => {
    let attempts = 0
    const fixture = admin({
      instances: [instance({ state: 'deleted' })],
      invoke: (target) => {
        if (target === LIST) return []
        attempts += 1
        if (attempts === 1) throw new Error('response lost after terminal commit')
        return summary(instance({ state: 'deleted' }))
      },
    })
    const api = await fixture.connect()
    await expect(api.list()).resolves.toEqual([])
    await expect(api.delete('@instance-node')).rejects.toThrow('response lost')
    await expect(api.delete('@instance-node')).resolves.toMatchObject({ state: 'deleted' })
    const [first, second] = fixture.calls.slice(1).map(({ value }) => value)
    expect(first).not.toEqual(second)
  })

  test('retrieves a root identity transfer scoped to the exact Instance and recipient', async () => {
    const recipient = {
      kty: 'EC',
      crv: 'P-256',
      x: 'x'.repeat(43),
      y: 'y'.repeat(43),
      kid: 'r'.repeat(43),
    } as const
    const transfer = (requestId: string) => ({
      format: 'astrale.instance-root-transfer',
      version: 1,
      requestId,
      instance: '@instance-node',
      issuer: 'https://demo.eu.astrale.ai',
      subject: 's'.repeat(43),
      recipientThumbprint: recipient.kid,
      jwe: 'a.b.c.d.e',
    })
    const fixture = admin({
      instances: [instance({ issuer: 'https://demo.eu.astrale.ai' })],
      invoke: (_target, value) => transfer((value as { requestId: string }).requestId),
    })
    const retrieved = await (
      await fixture.connect()
    ).retrieveRootIdentity('demo.eu.astrale.ai', recipient)
    expect(retrieved.instance.id).toBe('@instance-node')
    expect(retrieved.transfer).toEqual(transfer(retrieved.transfer.requestId) as never)
    expect(fixture.calls).toEqual([
      {
        target: `${INSTANCE}.retrieveRootIdentity`,
        value: { requestId: generated('retrieve-root'), recipient },
      },
    ])
  })

  test("decides the caller's Admin ownership of every Instance in one ordered batch", async () => {
    const decisions = mock(async (_checks: unknown) => [true, false])
    const remote = adminSession()
    Object.defineProperty(remote.session, 'auth', { value: { can: decisions } })
    const owner = await connectAdminInstances({
      session: remote.session,
      graph: { query: mock() } as unknown as AdminGraphQueryApi,
    })
    const listed = [summary(instance()), { ...summary(instance()), id: '@other-node' }]
    expect(await owner.owns(listed as never)).toEqual([true, false])
    expect(decisions).toHaveBeenCalledTimes(1)
    expect(decisions).toHaveBeenCalledWith([
      {
        policy: AdminContract.policies.ownInstanceOrAdministerAdminInstance,
        object: 'instance-node',
      },
      { policy: AdminContract.policies.ownInstanceOrAdministerAdminInstance, object: 'other-node' },
    ])
    expect(await owner.owns([])).toEqual([])
    expect(decisions).toHaveBeenCalledTimes(1)

    decisions.mockImplementationOnce(async () => [true])
    await expect(owner.owns(listed as never)).rejects.toThrow('misaligned')
  })

  test('retrieves the root token of the exact Instance node, refusing an expired or malformed one', async () => {
    const expiresAt = Math.floor(Date.now() / 1_000) + 300
    let answer: unknown = {
      token: 'root-token',
      issuer: 'https://demo.eu.astrale.ai/api',
      expiresAt,
    }
    const fixture = admin({ fleet: null, invoke: () => answer })
    const api = await fixture.connect()
    expect(await api.retrieveRootToken('@instance-node')).toEqual(answer as never)
    // No lookup: the receiver is the exact Node, and the input is empty.
    expect(fixture.calls).toEqual([{ target: `${INSTANCE}.retrieveRootToken`, value: {} }])
    expect(fixture.query).not.toHaveBeenCalled()

    await expect(api.retrieveRootToken('demo.eu.astrale.ai')).rejects.toThrow(
      'Admin Instance id is invalid.',
    )
    for (const invalid of [
      { token: 'root-token', issuer: 'https://demo.eu.astrale.ai/api', expiresAt: expiresAt - 600 },
      { token: '', issuer: 'https://demo.eu.astrale.ai/api', expiresAt },
      { token: 'root-token', issuer: 'not a url', expiresAt },
      { token: 'root-token', expiresAt },
    ]) {
      answer = invalid
      await expect(api.retrieveRootToken('@instance-node')).rejects.toThrow(TypeError)
    }
  })

  test('invites, observes and reconciles an Invitation, exposing its reserved Shell User', async () => {
    const fixture = admin({
      instances: [instance()],
      invoke: () => ({ ...INVITATION, target: { instance: 'instance-node', user: 'user-node' } }),
    })
    const api = await fixture.connect()
    const expected = { ...INVITATION, user: '@user-node' }
    await expect(api.invite('demo.eu.astrale.ai', 'Person@Example.com', 7)).resolves.toEqual(
      expected,
    )
    await expect(api.statusInvitation('@invitation-node')).resolves.toEqual(expected)
    await expect(api.reconcileInvitation('@invitation-node')).resolves.toEqual(expected)
    expect(fixture.calls).toEqual([
      {
        target: `${INSTANCE}.inviteUser`,
        value: { operationId: generated('invite'), email: 'Person@Example.com', expiresInDays: 7 },
      },
      { target: '@invitation-node::admin.astrale.ai:class.Invitation.method.status', value: {} },
      {
        target: '@invitation-node::admin.astrale.ai:class.Invitation.method.reconcile',
        value: { operationId: generated('reconcile-invitation') },
      },
    ])
    await expect(
      api.statusInvitation('@invitation-node::admin.astrale.ai:class.Invitation.method.status'),
    ).rejects.toThrow('Admin Invitation id is invalid.')
  })

  test('observes every Invitation state exactly, never collapsing progress into completion', async () => {
    const states = [
      'pending',
      'accepted',
      'registering',
      'registered',
      'completed',
      'cancelled',
      'expired',
      'failed',
    ]
    for (const state of states) {
      const api = await admin({ invoke: () => ({ ...INVITATION, state }) }).connect()
      await expect(api.statusInvitation('@invitation-node')).resolves.toMatchObject({ state })
    }
  })

  test.each([
    ['another Invitation', { id: '@other-invitation' }],
    ['no Instance', { instance: undefined }],
    ['Fleet access', { access: 'administrator' }],
    ['another target Instance', { target: { instance: 'other-instance', user: 'user-node' } }],
  ] as const)('refuses an Invitation answer for %s', async (_label, mismatch) => {
    const api = await admin({ invoke: () => ({ ...INVITATION, ...mismatch }) }).connect()
    await expect(api.statusInvitation('@invitation-node')).rejects.toThrow(
      'Admin Invitation status does not match its requested scope.',
    )
  })

  test('refuses an invitation answer for another Instance or email', async () => {
    for (const mismatch of [{ instance: '@another-instance' }, { email: 'another@example.com' }]) {
      const api = await admin({
        instances: [instance()],
        invoke: () => ({ ...INVITATION, ...mismatch }),
      }).connect()
      await expect(api.invite('demo.eu.astrale.ai', 'person@example.com')).rejects.toThrow(
        'Admin Instance invitation does not match its requested scope.',
      )
    }
  })

  test('refuses malformed inventory and Method outputs', async () => {
    const list = (output: unknown) =>
      admin({ invoke: () => output })
        .connect()
        .then((api) => api.list())
    await expect(list({})).rejects.toThrow('Admin Instance inventory is invalid.')
    await expect(list([summary(instance({ state: 'mystery' }))])).rejects.toThrow(
      'Admin Instance state is invalid.',
    )
    await expect(list([{ ...summary(instance()), issuer: 'not-an-issuer' }])).rejects.toThrow(
      'Admin Instance issuer is invalid.',
    )
    const failed = admin({
      instances: [instance()],
      invoke: () => ({ ...summary(instance()), failure: {} }),
    })
    await expect((await failed.connect()).status('demo.eu.astrale.ai')).rejects.toThrow(
      'Admin failure message is invalid.',
    )
    const unknown = admin({
      instances: [instance()],
      invoke: () => ({ ...INVITATION, state: 'unknown' }),
    })
    await expect(
      (await unknown.connect()).invite('demo.eu.astrale.ai', 'person@example.com'),
    ).rejects.toThrow('Admin Invitation state is invalid.')
  })
})

function instance(input: Readonly<{ state?: unknown; issuer?: unknown }> = {}): Node {
  const property = AdminContract.properties.instance
  return Object.freeze({
    id: NodeId('instance-node'),
    class: ClassKey.of(AdminContract.classes.Instance),
    props: normalizeProperties({
      [property.slug]: 'demo',
      [property.url]: 'https://demo.eu.astrale.ai',
      [property.state]: input.state ?? 'ready',
      [property.createdAt]: CREATED_AT,
      [property.updatedAt]: CREATED_AT,
      ...(input.issuer === undefined ? {} : { [property.issuer]: input.issuer }),
    }),
  })
}

/** The InstanceSummary Admin's Methods answer for one Instance Node. */
function summary(node: Node): Record<string, unknown> {
  const property = AdminContract.properties.instance
  return {
    id: `@${node.id}`,
    slug: node.props[property.slug],
    url: node.props[property.url],
    ...(node.props[property.issuer] === undefined ? {} : { issuer: node.props[property.issuer] }),
    state: node.props[property.state],
    createdAt: node.props[property.createdAt],
    updatedAt: node.props[property.updatedAt],
  }
}
