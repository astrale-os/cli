/**
 * A fixture instance for Live, and View as on it. The instance is stood in for at the Studio's own
 * boundary (`/api/instances`, `/api/live/read`, and a Schema read of the instance, answered from the
 * Project's code), and answers each read by whom it is made as: its root sees every Ticket and
 * Invoice; Ada, one Ticket and no Invoice; Max, nothing; Grace, of the Support group, every Ticket
 * and no Invoice. A release reaches the Studio's server.
 * `INV-001` holds a file, a PDF its Class says is one; its bytes are the fixture's (`FILE`).
 *
 * For Access, it answers which Nodes a reader reads (its Ticket's status withheld from Ada), how far
 * it reaches from one, and the Policy checks it satisfies: the root all of them, Ada those on its
 * Ticket, Grace those on every Ticket, Max none.
 *
 * Its Identities are the kinds a real instance holds: people and groups (the Shell's), the CRM's
 * own Roles, the Kernel's platform Roles and its Functions. As a real instance, it views only as
 * those that sign in, the people: the root reads their issuer and subject, and no one else's.
 */
import type { LiveAnswer, LiveCall } from '@shared/contracts/live'
import type { InstancesState } from '@shared/contracts/project'

import { type APIRequestContext, expect, type Page } from './test'

export const INSTANCE = 'fixture'
const ORIGIN = 'crm.studio-demo.astrale.ai'
const TICKET = `${ORIGIN}:class.Ticket`
const INVOICE = `${ORIGIN}:class.Invoice`
/** The file Property of an Invoice, and the file `INV-001` holds in it. */
export const ATTACHMENT = `${ORIGIN}:class.Invoice.property.attachment`
export const FILE = {
  digest: `sha256:${'4'.repeat(64)}`,
  mediaType: 'application/pdf',
  size: 1234,
}

const instances: InstancesState = {
  active: INSTANCE,
  instances: [
    {
      name: INSTANCE,
      url: 'https://fixture.example.test',
      active: true,
      kind: 'bookmark',
      owned: true,
      root: { status: 'proven', identity: 'fixture-root' },
    },
  ],
}

const PERSON = 'shell.astrale.ai:class.User'
const GROUP = 'shell.astrale.ai:class.Group'
const CRM_ROLE = `${ORIGIN}:class.Role`
const KERNEL_ROLE = 'kernel.astrale.ai:class.Role'
const FUNCTION = 'kernel.astrale.ai:class.Function'
const KINDS = [
  { key: PERSON, name: 'People' },
  { key: GROUP, name: 'Groups' },
  { key: CRM_ROLE, name: 'Roles · CRM' },
  { key: KERNEL_ROLE, name: 'Roles · Kernel' },
  { key: FUNCTION, name: 'Functions' },
]
const IDENTITIES: {
  id: string
  class: string
  name: string
  detail?: string
  members?: true
  /** the groups it is a member of */
  of?: string[]
  /** the identities it acts as: its composition's `extends_with` Edges */
  extends?: string[]
  /** it signs in: its issuer and subject are set */
  signsIn?: true
}[] = [
  { id: 'ada', class: PERSON, name: 'Ada Lovelace', detail: 'ada@example.test', signsIn: true },
  {
    id: 'grace',
    class: PERSON,
    name: 'Grace Hopper',
    detail: 'grace@example.test',
    of: ['support'],
    extends: ['support'],
    signsIn: true,
  },
  { id: 'max', class: PERSON, name: 'Max Planck', detail: 'max@example.test', signsIn: true },
  { id: 'support', class: GROUP, name: 'Support', members: true, extends: ['agent'] },
  { id: 'agent', class: CRM_ROLE, name: 'Support agent', detail: 'Works the tickets' },
  { id: 'reader', class: KERNEL_ROLE, name: 'reader', detail: 'May read the graph' },
  { id: 'writer', class: KERNEL_ROLE, name: 'writer', detail: 'May write the graph' },
  { id: 'send-invoice', class: FUNCTION, name: 'sendInvoice' },
]

const title = { key: 'title', label: 'Title', kind: 'text' } as const
const CLASSES = [
  { key: TICKET, name: 'Ticket', properties: [title], nameProperty: 'title' },
  { key: INVOICE, name: 'Invoice', properties: [title], nameProperty: 'title' },
]
const node = (id: string, cls: string, name: string, more: Record<string, unknown> = {}) => ({
  id,
  class: cls,
  name,
  values: { title: name, ...more },
})
/** The Nodes of each Class, as each reader may read them: absent is denied. */
const NODES: Record<string, Partial<Record<string, ReturnType<typeof node>[]>>> = {
  root: {
    [TICKET]: [
      node('t1', TICKET, 'Printer jam', { status: 'open' }),
      node('t2', TICKET, 'Refund request', { status: 'waiting' }),
      node('t3', TICKET, 'Password reset', { status: 'closed' }),
    ],
    [INVOICE]: [node('i1', INVOICE, 'INV-001'), node('i2', INVOICE, 'INV-002')],
  },
  ada: { [TICKET]: [node('t2', TICKET, 'Refund request', { status: 'waiting' })] },
  max: {},
  grace: {
    [TICKET]: [
      node('t1', TICKET, 'Printer jam', { status: 'open' }),
      node('t2', TICKET, 'Refund request', { status: 'waiting' }),
      node('t3', TICKET, 'Password reset', { status: 'closed' }),
    ],
  },
}
/** The values of a Node each reader reads, but is not shown. */
const WITHHELD: Record<string, Record<string, readonly string[]>> = { ada: { t2: ['status'] } }
const LABELS: Record<string, string> = { title: 'Title', status: 'Status' }

const ok = (value: unknown): LiveAnswer => ({ ok: true, value })
const DENIED: LiveAnswer = { ok: false, error: 'Access denied.', denied: true }
/** What the Studio's server answers when the instance will not be viewed as the reader. */
export const VIEW_REFUSED =
  'The instance refused to view as this identity: Identity was not found, or has no registered issuer and subject.'
/** How an identity acts as another, as the Kernel composes identities. */
const EXTENDS_WITH = 'kernel.astrale.ai:class.extends_with'
/** The fixed references the root resolves: the Domain's Roles, by core path, those it holds. */
const CORE_PATHS: Record<string, string> = { [`/:${ORIGIN}:core.agent`]: 'agent' }

/** What names an Identity's sign-in. */
const ISSUER = 'kernel.astrale.ai:class.Identity.property.iss'
const SUBJECT = 'kernel.astrale.ai:class.Identity.property.sub'

/** How the fixture instance differs from what it answers by default. */
export interface FixtureOptions {
  /** it refuses to say which Properties hold a file */
  readonly filesRefused?: true
  /** it refuses to be viewed as anyone, as when the root may no longer impersonate */
  readonly viewRefused?: true
}

/** What the fixture instance answers `call`, read as `as` (its root when undefined). */
function answer(as: string | undefined, call: LiveCall, options: FixtureOptions): LiveAnswer {
  if (as !== undefined && options.viewRefused)
    return { ok: false, error: VIEW_REFUSED, refused: true }
  const reader = as ?? 'root'
  const input = call.input as Record<string, unknown>
  const nodesOf = (classes: readonly string[]) => {
    const readable = classes.map((cls) => NODES[reader]?.[cls])
    return readable.some((one) => one === undefined) ? undefined : readable.flat()
  }
  const read = (id: unknown) =>
    Object.values(NODES[reader] ?? {})
      .flat()
      .find((one) => one?.id === id)
  switch (`${call.source}.${call.method}`) {
    case 'identities.kinds':
      return ok(KINDS)
    case 'identities.identities': {
      const text = String(input.text).toLowerCase()
      const kinds = input.kinds as string[]
      const within = input.within as string | undefined
      return ok({
        identities: IDENTITIES.filter(
          (one) =>
            kinds.includes(one.class) &&
            one.name.toLowerCase().includes(text) &&
            (within === undefined || one.of?.includes(within)),
        ).map(({ of: _of, signsIn: _signsIn, extends: _extends, ...one }) => one),
      })
    }
    case 'graph.count': {
      // Edges: the root counts one per relationship; the others may read none
      if (input.edges) return reader === 'root' ? ok({ value: 1, more: false }) : DENIED
      const known = (input.nodes as string[]).filter((one) => one === TICKET || one === INVOICE)
      // the fixture's other Classes hold nothing the root may not read, and nothing for the others
      if (known.length === 0) return reader === 'root' ? ok({ value: 0, more: false }) : DENIED
      const found = nodesOf(known)
      return found ? ok({ value: found.length, more: false }) : DENIED
    }
    case 'finder.domains':
      return ok([{ id: ORIGIN, name: 'CRM', origin: ORIGIN }])
    case 'finder.classes':
      return ok(CLASSES)
    case 'finder.describe':
      return ok(CLASSES.filter((one) => (input.classes as string[]).includes(one.key)))
    case 'finder.nodes': {
      const found = nodesOf(input.classes as string[])
      return found ? ok({ nodes: found }) : DENIED
    }
    case 'finder.count': {
      const found = nodesOf(input.classes as string[])
      return found ? ok({ value: found.length, more: false }) : DENIED
    }
    case 'finder.node': {
      const found = read(input.id)
      const held =
        found?.id === 'i1'
          ? [{ key: ATTACHMENT, label: 'Attachment', kind: 'text', value: FILE }]
          : []
      const values = Object.entries(found?.values ?? {}).map(([key, value]) => ({
        key,
        label: LABELS[key] ?? key,
        kind: 'text',
        value,
      }))
      return found
        ? ok({
            id: found.id,
            class: found.class,
            name: found.name,
            properties: [...values, ...held],
          })
        : DENIED
    }
    case 'graph.seen': {
      const nodes: Record<string, unknown> = {}
      for (const id of input.ids as string[]) {
        // an Identity, which the root alone reads: its sign-in, when it has one
        const identity = reader === 'root' && IDENTITIES.find((one) => one.id === id)
        if (identity) {
          const values = identity.signsIn
            ? { [ISSUER]: 'https://id.example.test', [SUBJECT]: id }
            : {}
          nodes[id] = { class: identity.class, withheld: [], ...(input.values ? { values } : {}) }
          continue
        }
        const found = read(id)
        if (!found) continue
        const withheld = WITHHELD[reader]?.[id] ?? []
        const values = Object.fromEntries(
          Object.entries(found.values).filter(([key]) => !withheld.includes(key)),
        )
        nodes[id] = { class: found.class, withheld, ...(input.values ? { values } : {}) }
      }
      return ok({ nodes, complete: true })
    }
    case 'graph.reach': {
      // from a Node it may not read, nothing is reached
      if (!read(input.id)) return ok(null)
      // the root reaches 2 Nodes along the first relationship, 3 along the second, none further;
      // the others reach those along the first alone
      return ok(
        (input.steps as unknown[]).map((_, step) => {
          const all = [2, 3][step] ?? 0
          return { value: reader === 'root' || step === 0 ? all : 0, more: false }
        }),
      )
    }
    case 'graph.can':
      // as the Kernel's, the root's answer is its Policies' alone, which admit it to nothing here;
      // the Kernel lets it call every Method before any Policy. Grace holds the agent Role, through
      // Support
      return ok(
        (input.checks as { object?: unknown }[]).map(
          (check) =>
            (reader === 'ada' && check.object === 't2') ||
            (reader === 'grace' && String(check.object).startsWith('t')) ||
            (reader === 'grace' &&
              (check.object as { kind?: unknown; name?: unknown } | undefined)?.kind === 'core' &&
              (check.object as { name?: unknown }).name === 'agent'),
        ),
      )
    case 'graph.around': {
      // a Node the reader reads, alone: its values, and the file `INV-001` holds
      const found = read(input.id)
      if (found)
        return ok({
          nodes: [
            {
              path: found.id,
              className: found.class.slice(`${ORIGIN}:class.`.length),
              data: { ...found.values, ...(found.id === 'i1' ? { [ATTACHMENT]: FILE } : {}) },
            },
          ],
          edges: [],
          reads: 1,
          ms: 0,
        })
      // the root reads each identity's composition: whom it acts as
      const from = IDENTITIES.find((one) => one.id === input.id)
      if (!from) return { ok: false, error: 'The fixture does not answer graph.around.' }
      if (reader !== 'root') return DENIED
      const asked = (input.steps as { via: string }[]).some((step) => step.via === EXTENDS_WITH)
      const to = asked ? (from.extends ?? []) : []
      const drawn = [from, ...to.map((id) => IDENTITIES.find((one) => one.id === id)!)]
      return ok({
        nodes: drawn.map((one) => ({
          path: one.id,
          className: one.class,
          data: { name: one.name },
        })),
        edges: to.map((id) => ({ from: from.id, to: id, edgeName: EXTENDS_WITH })),
        reads: 1,
        ms: 0,
      })
    }
    case 'graph.paths':
      return ok(
        reader === 'root'
          ? Object.fromEntries(
              (input.paths as string[]).flatMap((path) =>
                CORE_PATHS[path] ? [[path, CORE_PATHS[path]]] : [],
              ),
            )
          : {},
      )
    case 'graph.files':
      if (options.filesRefused) return { ok: false, error: 'The Schema could not be read.' }
      return ok(
        input.class === INVOICE
          ? { [ATTACHMENT]: { maxBytes: 10 * 1024 * 1024, mediaTypes: ['application/pdf'] } }
          : {},
      )
    default:
      return { ok: false, error: `The fixture does not answer ${call.source}.${call.method}.` }
  }
}

/** Every read the page made of the fixture instance. */
export interface Seen {
  reads: { as: string | undefined; call: LiveCall }[]
  /** the identity each Schema read of the instance named, `root` for none */
  schemaReads: string[]
  /** each file whose bytes the page asked */
  files: unknown[]
}

/** What the page asked the server to release: whom it viewed the instance as. */
export interface Release {
  instance: string
  as?: string
  /** sent to outlive the page, as one sent while it goes must */
  keepalive: boolean
}

const RELEASED = 'e2e.live-fixture.released'

/**
 * Every viewer the page released, across reloads. A release sent as the page goes reaches no route
 * Playwright sees: each is noted as the page sends it.
 */
export const released = (page: Page): Promise<Release[]> =>
  page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? '[]') as Release[], RELEASED)

/**
 * Live on the fixture instance, its Query tab in `mode`, on the page loaded next. A Schema read of
 * the instance is answered from the Project's code: the fixture instance runs what the Project
 * declares.
 */
export async function liveOnFixture(
  page: Page,
  request: APIRequestContext,
  mode: 'graph' | 'finder',
  options: FixtureOptions = {},
): Promise<Seen> {
  const seen: Seen = { reads: [], schemaReads: [], files: [] }
  const { root } = (await (await request.get('/api/project/folder')).json()) as { root: string }
  await page.addInitScript(
    ({ root, instance, mode, key }) => {
      // under the page's own `fetch`, which an app's page wraps to carry its session
      const send = window.fetch.bind(window)
      const noting = (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : String(input), location.href)
        if (url.pathname === '/api/live/release') {
          const noted = JSON.parse(sessionStorage.getItem(key) ?? '[]') as unknown[]
          const body = JSON.parse(String(init?.body)) as Record<string, unknown>
          const release = { ...body, keepalive: init?.keepalive === true }
          sessionStorage.setItem(key, JSON.stringify([...noted, release]))
        }
        return send(input, init)
      }
      window.fetch = Object.assign(noting, window.fetch)
      if (sessionStorage.getItem('e2e.live-fixture')) return
      sessionStorage.setItem('e2e.live-fixture', 'on')
      localStorage.setItem(
        'studio.project',
        JSON.stringify({ state: { mode: 'live', instances: { [root]: instance } }, version: 0 }),
      )
      localStorage.setItem('astrale-studio.live-query-mode', mode)
    },
    { root, instance: INSTANCE, mode, key: RELEASED },
  )
  await page.route('**/api/instances', (route) => route.fulfill({ json: instances }))
  await page.route('**/api/instances/domains?*', (route) =>
    route.fulfill({
      json: { ok: true, domains: [{ origin: ORIGIN, name: 'local' }] },
    }),
  )
  // what the fixture instance runs depends on nothing it runs
  await page.route('**/api/live/domains', (route) =>
    route.fulfill({ json: { ok: true, domains: [{ origin: ORIGIN, dependencies: [] }] } }),
  )
  await page.route(
    (url) => url.pathname.startsWith('/api/domain/') && url.searchParams.has('live'),
    (route) => {
      const url = new URL(route.request().url())
      seen.schemaReads.push(url.searchParams.get('as') ?? 'root')
      url.searchParams.delete('live')
      url.searchParams.delete('as')
      return route.continue({ url: url.toString() })
    },
  )
  await page.route('**/api/live/read', (route) => {
    const body = route.request().postDataJSON() as {
      instance: string
      as?: string
      calls: LiveCall[]
    }
    expect(body.instance).toBe(INSTANCE)
    for (const call of body.calls) seen.reads.push({ as: body.as, call })
    return route.fulfill({ json: body.calls.map((call) => answer(body.as, call, options)) })
  })
  // a file's bytes, served as the Studio's server serves them: to be saved, never shown
  await page.route('**/api/live/file', (route) => {
    seen.files.push(route.request().postDataJSON())
    return route.fulfill({
      body: Buffer.alloc(FILE.size, 1),
      headers: {
        'content-type': 'application/octet-stream',
        'content-disposition': 'attachment',
        'x-content-type-options': 'nosniff',
      },
    })
  })
  return seen
}

/** View the fixture instance as the person whose name starts with `name`. */
export async function viewAs(page: Page, name: string, id: string): Promise<void> {
  await page.getByTestId('instance-selector').click()
  const menu = page.getByTestId('instance-menu')
  await expect(menu).toBeVisible()
  // View as is applied: nothing on it says otherwise
  await expect(menu.getByText(/not applied/i)).toHaveCount(0)
  await page.getByTestId('view-as-search').fill(name)
  await page.locator(`[data-identity="${id}"]`).click()
  await expect(menu).toBeHidden()
}
