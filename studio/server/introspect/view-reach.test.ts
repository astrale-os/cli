import { afterAll, afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type { DefinitionLink, IrClass, IrMethod, SchemaIR } from '../../shared/contracts/schema'

import { buildViews } from './anatomy/views'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A Domain written to a temporary directory, removed after the test or, `shared`, after all. */
function project(files: Record<string, string>, shared = false): string {
  const root = mkdtempSync(join(tmpdir(), 'studio-view-reach-'))
  if (shared) afterAll(() => rmSync(root, { recursive: true, force: true }))
  else roots.push(root)
  // the frontend is found through the Project's Domain module
  const config = `import { defineProject } from '@astrale-os/sdk/project'
import { domain } from './domain.js'
export default defineProject({ domain })
`
  for (const [path, text] of Object.entries({ 'astrale.config.ts': config, ...files })) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

const method = (name: string, isStatic = false): IrMethod => ({
  name,
  input: {},
  output: { mode: 'value', schema: {} },
  static: isStatic,
  abstract: false,
  executable: true,
  auth: 'authorized',
})

const invoiceClass = (name: string, more: Partial<IrClass> = {}): IrClass => ({
  type: 'node',
  name,
  origin: 'billing.example',
  ref: { origin: 'billing.example', kind: 'class', name },
  properties: {},
  methods: {},
  ...more,
})

/** Invoices a Customer is billed for: one Function, instance, static and inherited Methods. */
const billing: SchemaIR = {
  version: 'v1',
  format: 'astrale.dsl',
  domain: 'billing.example',
  importsByKey: {},
  importedClassesByKey: {},
  classes: {
    Document: invoiceClass('Document', { methods: { archive: method('archive') } }),
    Invoice: invoiceClass('Invoice', {
      extends: ['Document'],
      methods: { approve: method('approve'), issue: method('issue', true) },
    }),
    Customer: invoiceClass('Customer'),
  },
  functions: {
    summarize: {
      name: 'summarize',
      input: {},
      output: { mode: 'value', schema: {} },
      auth: 'authorized',
    },
  },
  views: {},
  policies: {},
  dependencies: [],
  core: { nodes: {}, edges: [] },
}

/** The overlay's reading of the Domain's own Query, as the Bundle carries it. */
const openInvoices: DefinitionLink = {
  kind: 'query',
  id: 'billing.invoice.open',
  name: 'openInvoices',
  file: 'queries/open.ts',
  line: 3,
  classes: ['Invoice'],
  effects: [{ kind: 'read', class: 'Invoice', verb: 'where', file: 'queries/open.ts', line: 4 }],
}

const reach = { ir: billing, definitions: [openInvoices] }

const schema = (views: string) =>
  `export const schema = defineSchema('billing.example', { name: 'Billing', views: { ${views} } })\n`

const desk = project(
  {
    'package.json': JSON.stringify({
      name: '@example/billing',
      imports: { '#queries/*': './queries/*.ts' },
    }),
    'schema/index.ts': schema('desk: view({})'),
    'domain.ts': `import { defineFrontend, vite } from '@astrale-os/sdk/domain'
export const frontend = defineFrontend({ schema, source: vite(), routes: { desk: { path: '/desk', document: 'desk.html' } } })
`,
    'desk.html': `<!doctype html><div id="root"></div><script type="module" src="/src/desk.tsx"></script>\n`,
    'queries/open.ts': `import { defineQuery } from '@astrale-os/sdk/query'

export const openInvoices = defineQuery()('billing.invoice.open', {
  build: (_, d) => d.Invoice.where((invoice) => invoice.open.is(true)).all(),
})
`,
    'src/desk.tsx': `import { useAction, useDomain, useObject, useQuery } from '@astrale-os/shell-react'
import { createRoot } from 'react-dom/client'

import { openInvoices } from '#queries/open'
import { schema } from '../schema/index.js'
import { Approve } from './approve.js'
import { customers } from './data.js'
import { usePaged } from './paged.js'

function Desk({ name }: { name: string }) {
  const domain = useDomain(schema).domain
  const open = usePaged(openInvoices)
  const known = useQuery(customers, undefined)
  const summarize = useAction(domain.functions.summarize)
  const { Invoice } = domain.classes
  const issue = useAction(Invoice.static.methods.issue)
  const named = useAction(domain.classes.Invoice.methods[name])
  const picked = useQuery(pickQuery(name), undefined)
  const customer = useObject(domain.classes.Customer, name)
  const archive = useAction(Invoice.methods.archive)
  const refund = useAction(Invoice.methods.refund)
  return <Approve />
}

createRoot(document.getElementById('root')!).render(<Desk name="draft" />)
`,
    'src/approve.tsx': `import { useAction, useDomain } from '@astrale-os/shell-react'
import { schema } from '../schema/index.js'

export function Approve() {
  const approve = useAction(useDomain(schema).domain.classes.Invoice.methods.approve)
  return null
}
`,
    'src/paged.ts': `import { useQuery } from '@astrale-os/shell-react'

export function usePaged(query) {
  return useQuery(query, undefined)
}
`,
    // a module the SDK's reading leaves out: the View's own, outside the overlay
    'src/data.tsx': `import { defineQuery } from '@astrale-os/sdk/query'

export const customers = defineQuery()('billing.view.customers', {
  build: (_, d) => d.Customer.where((customer) => customer.active.is(true)).all(),
})
`,
  },
  true,
)
const [deskView] = buildViews(desk, 'schema', { desk: { name: 'desk' } }, undefined, reach)
const deskReach = deskView?.reach?.status === 'read' ? deskView.reach : undefined

test('a View reads the module scripts of its route document, through the Vite root', () => {
  expect(deskReach).toMatchObject({
    status: 'read',
    scope: 'view',
    sharedWith: [],
    entries: ['src/desk.tsx'],
  })
  // the entry, the components and hooks it imports, the Query module: not the Schema
  expect(deskReach?.files).toBe(5)
})

test('a call is keyed as the bundle keys it, a Method by its declaring Class, where the code names it', () => {
  // through destructuring and imports; a Function by its own key
  expect(deskReach?.calls).toEqual([
    { key: 'Document.archive', sites: [{ file: 'src/desk.tsx', line: 20 }] },
    { key: 'Invoice.approve', sites: [{ file: 'src/approve.tsx', line: 5 }] },
    { key: 'Invoice.issue', sites: [{ file: 'src/desk.tsx', line: 16 }] },
    { key: 'summarize', sites: [{ file: 'src/desk.tsx', line: 14 }] },
  ])
})

test('a Query read names the Classes the overlay’s definition reads; the View’s own is named alone', () => {
  expect(deskReach?.definitions).toEqual([
    // handed to a hook through a parameter: the site is where the caller names it
    { kind: 'query', id: 'billing.invoice.open', sites: [{ file: 'src/desk.tsx', line: 12 }] },
    { kind: 'query', id: 'billing.view.customers', sites: [{ file: 'src/desk.tsx', line: 13 }] },
  ])
  expect(deskReach?.reads).toEqual([
    // through its Class handle only: what the View's own Query reads is not read
    { class: 'Customer', definitions: [], sites: [{ file: 'src/desk.tsx', line: 19 }] },
    { class: 'Invoice', definitions: ['billing.invoice.open'], sites: [] },
  ])
  expect(deskReach?.ownDefinitions).toEqual([
    {
      kind: 'query',
      id: 'billing.view.customers',
      name: 'customers',
      file: 'src/data.tsx',
      line: 3,
      classes: [],
    },
  ])
})

test('a computed or undeclared call target is a gap, never a guessed call', () => {
  expect(deskReach?.gaps).toEqual([
    {
      file: 'src/desk.tsx',
      line: 17,
      reason:
        'names a callable through a key the reading cannot tell: `domain.classes.Invoice.methods[name]`',
    },
    {
      file: 'src/desk.tsx',
      line: 18,
      reason: 'calls `useQuery` with a target the reading cannot tell: `pickQuery(name)`',
    },
    {
      file: 'src/desk.tsx',
      line: 21,
      reason:
        'names `Invoice.refund`, which the Domain’s Schema does not declare: `Invoice.methods.refund`',
      undeclared: 'Invoice.refund',
    },
  ])
})

test('where the behavior data reads the View, it says what the View calls and runs; the reading, the rest', () => {
  const at = (line: number, file = 'src/desk.tsx') => ({
    file,
    line,
    column: 3,
    endLine: line,
    endColumn: 20,
  })
  const SEND = 'mail.example:class.Mail.send'
  const unread = 'calls something the reading cannot tell, or loads code it cannot read'
  const [view] = buildViews(desk, 'schema', { desk: { name: 'desk' } }, undefined, {
    ...reach,
    views: [
      {
        slug: 'desk',
        queries: ['billing.invoice.open'],
        mutations: [],
        // it knows which Domain a call is of, where the reading guesses it by a Class's name
        calls: ['Invoice.approve', SEND],
        sites: [
          { kind: 'query', name: 'billing.invoice.open', ...at(12) },
          { kind: 'call', name: 'Invoice.approve', ...at(5, 'src/approve.tsx') },
          { kind: 'call', name: SEND, ...at(17) },
        ],
        gaps: [
          { file: 'src/desk.tsx', line: 18, reason: unread },
          // where the reading finds a callable no Schema declares, it says which
          { file: 'src/desk.tsx', line: 21, reason: unread },
        ],
      },
    ],
  })
  const read = view?.reach?.status === 'read' ? view.reach : undefined
  expect(read?.calls).toEqual([
    { key: 'Invoice.approve', sites: [{ file: 'src/approve.tsx', line: 5 }] },
    { key: SEND, sites: [{ file: 'src/desk.tsx', line: 17 }] },
  ])
  expect(read?.definitions).toEqual([
    { kind: 'query', id: 'billing.invoice.open', sites: [{ file: 'src/desk.tsx', line: 12 }] },
  ])
  // what a Query it runs reads, by the overlay's definition; a Class read by its handle, by the
  // reading; the View's own definitions, by the reading
  expect(read?.reads).toEqual([
    { class: 'Customer', definitions: [], sites: [{ file: 'src/desk.tsx', line: 19 }] },
    { class: 'Invoice', definitions: ['billing.invoice.open'], sites: [] },
  ])
  expect(read?.ownDefinitions?.map((each) => each.id)).toEqual(['billing.view.customers'])
  // the reading's own guesses at what the code calls give way to what the behavior data cannot tell
  expect(read?.gaps).toEqual([
    { file: 'src/desk.tsx', line: 18, reason: unread },
    {
      file: 'src/desk.tsx',
      line: 21,
      reason:
        'names `Invoice.refund`, which the Domain’s Schema does not declare: `Invoice.methods.refund`',
      undeclared: 'Invoice.refund',
    },
  ])
})

test('a Method of a Class the Schema imports is keyed by its Domain, as handlers key it', () => {
  const imported = (origin: string, name: string, more: Partial<IrClass> = {}): IrClass => ({
    ...invoiceClass(name, more),
    origin,
    ref: { origin, kind: 'class', name },
  })
  const ir: SchemaIR = {
    ...billing,
    importedClassesByKey: {
      'pay.example:class.Account': imported('pay.example', 'Account', {
        methods: { open: method('open', true) },
      }),
      'pay.example:class.Payment': imported('pay.example', 'Payment', {
        extendsRefs: [{ origin: 'pay.example', kind: 'class', name: 'Account' }],
        methods: { refund: method('refund') },
      }),
      'ledger.example:class.Entry': imported('ledger.example', 'Entry', {
        methods: { post: method('post') },
      }),
      'audit.example:class.Entry': imported('audit.example', 'Entry', {
        methods: { post: method('post') },
      }),
    },
  }
  const root = project({
    'schema/index.ts': schema('pay: view({})'),
    'domain.ts': `import { defineFrontend, vite } from '@astrale-os/sdk/domain'
export const frontend = defineFrontend({ schema, source: vite(), routes: { pay: { path: '/pay', document: 'pay.html' } } })
`,
    'pay.html': `<!doctype html><script type="module" src="/src/pay.tsx"></script>\n`,
    'src/pay.tsx': `import { useAction, useDomain } from '@astrale-os/shell-react'
import { createRoot } from 'react-dom/client'
import { schema as payments } from '@example/payments'

function Pay() {
  const { Payment, Entry } = useDomain(payments).domain.classes
  const refund = useAction(Payment.methods.refund)
  const open = useAction(Payment.static.methods.open)
  const post = useAction(Entry.methods.post)
  const settle = useAction(Payment.methods.settle)
  return null
}

createRoot(document.body).render(<Pay />)
`,
  })
  const [view] = buildViews(root, 'schema', { pay: { name: 'pay' } }, undefined, {
    ir,
    definitions: [],
  })
  const read = view?.reach?.status === 'read' ? view.reach : undefined
  expect(read?.calls).toEqual([
    { key: 'pay.example:class.Account.open', sites: [{ file: 'src/pay.tsx', line: 8 }] },
    { key: 'pay.example:class.Payment.refund', sites: [{ file: 'src/pay.tsx', line: 7 }] },
  ])
  expect(read?.gaps.map((gap) => gap.reason)).toEqual([
    'names `Entry.post`, which more than one Domain it depends on declares (audit.example, ledger.example): `Entry.methods.post`',
    'names `Payment.settle`, which the Domain’s Schema does not declare: `Payment.methods.settle`',
  ])
})

test('a Class only a dependency’s Schema declares is keyed by its Domain, imported or through its handle', () => {
  const ref = (origin: string, name: string) => ({ origin, kind: 'class', name })
  const methodOf = { input: {}, output: { kind: 'value', schema: {} } }
  // the dependency Schemas, as the DSL Bundle carries them: none of these Classes is in the IR
  const closure = [
    {
      format: 'astrale.dsl',
      version: 'v1',
      origin: 'pay.example',
      name: 'Payments',
      classes: {
        Account: { ref: ref('pay.example', 'Account'), kind: 'node', methods: { close: methodOf } },
        Wallet: {
          ref: ref('pay.example', 'Wallet'),
          kind: 'node',
          extends: [ref('pay.example', 'Account')],
          methods: { topUp: methodOf },
        },
      },
    },
    {
      format: 'astrale.dsl',
      version: 'v1',
      origin: 'ship.example',
      name: 'Shipping',
      classes: { Parcel: { ref: ref('ship.example', 'Parcel'), kind: 'node', methods: {} } },
    },
  ]
  const schemaRoot = {
    format: 'astrale.dsl',
    version: 'v1',
    origin: 'billing.example',
    dependencies: {
      pay: { origin: 'pay.example', revision: 'sha256:1' },
      shipping: { origin: 'ship.example', revision: 'sha256:2' },
    },
  }
  const root = project({
    'schema/index.ts': schema('pay: view({})'),
    'domain.ts': `import { defineFrontend, vite } from '@astrale-os/sdk/domain'
export const frontend = defineFrontend({ schema, source: vite(), routes: { pay: { path: '/pay', document: 'pay.html' } } })
`,
    'pay.html': `<!doctype html><script type="module" src="/src/pay.tsx"></script>\n`,
    'src/pay.tsx': `import { useAction, useDomain } from '@astrale-os/shell-react'
import { createRoot } from 'react-dom/client'
import { schema as payments } from '@example/payments'
import { schema } from '../schema/index.js'

function Pay() {
  const topUp = useAction(useDomain(payments).domain.classes.Wallet.methods.topUp)
  const { pay, shipping } = useDomain(schema).domain.dependencies
  const close = useAction(pay.classes.Wallet.methods.close)
  const ship = useAction(shipping.classes.Parcel.methods.ship)
  const quote = useAction(shipping.functions.quote)
  return null
}

createRoot(document.body).render(<Pay />)
`,
  })
  const [view] = buildViews(root, 'schema', { pay: { name: 'pay' } }, undefined, {
    ir: billing,
    definitions: [],
    schemaRoot,
    closure,
  })
  const read = view?.reach?.status === 'read' ? view.reach : undefined
  expect(read?.calls).toEqual([
    { key: 'pay.example:class.Account.close', sites: [{ file: 'src/pay.tsx', line: 9 }] },
    { key: 'pay.example:class.Wallet.topUp', sites: [{ file: 'src/pay.tsx', line: 7 }] },
  ])
  // a Method no Schema declares, and a dependency's function, stay what the reading cannot tell
  expect(read?.gaps.map((gap) => gap.reason)).toEqual([
    'names a callable of the dependency `shipping`, which the reading does not attribute: `shipping.classes.Parcel.methods.ship`',
    'names a callable of the dependency `shipping`, which the reading does not attribute: `shipping.functions.quote`',
  ])
})

test('a View no code serves states it; one whose code cannot be found is unread', () => {
  const bare = project({ 'schema/index.ts': schema('summary: view({})') })
  expect(buildViews(bare, 'schema', { summary: { name: 'summary' } }, undefined, reach)).toEqual([
    {
      slug: 'summary',
      kind: 'unknown',
      file: 'schema/index.ts',
      reach: {
        status: 'none',
        reason: 'The Domain declares no frontend: no code serves this View.',
      },
    },
  ])

  const missing = project({
    'schema/index.ts': schema('summary: view({})'),
    'domain.ts': `export const frontend = defineFrontend({ schema, source: vite() })\n`,
  })
  const [summary] = buildViews(
    missing,
    'schema',
    { summary: { name: 'summary' } },
    undefined,
    reach,
  )
  expect(summary?.reach).toEqual({
    status: 'unread',
    reason: 'The View’s document `index.html` does not exist.',
    file: 'domain.ts',
    line: 1,
  })
})

test('Views starting from one document share one reading, which says it is the frontend’s', () => {
  const root = project({
    'schema/index.ts': schema('inbox: view({}), archive: view({})'),
    'domain.ts': `export const frontend = defineFrontend({ schema, source: vite() })\n`,
    'index.html': `<script type="module" src="./src/main.ts"></script>\n`,
    'src/main.ts': `import { useAction, useDomain } from '@astrale-os/shell-react'
import { schema } from '../schema/index.js'
import * as panels from './panels.js'

const useApprove = () => useAction(useDomain(schema).domain.classes.Invoice.methods.approve)

mount(useApprove, panels)
`,
    'src/panels.ts': `import { useAction, useDomain } from '@astrale-os/shell-react'
import { schema } from '../schema/index.js'

export const useSummary = () => useAction(useDomain(schema).domain.functions.summarize)
`,
  })
  const views = buildViews(
    root,
    'schema',
    { inbox: { name: 'inbox' }, archive: { name: 'archive' } },
    undefined,
    reach,
  )
  expect(views.map((view) => [view.slug, view.reach])).toEqual([
    [
      'inbox',
      expect.objectContaining({
        status: 'read',
        scope: 'frontend',
        sharedWith: ['archive'],
        calls: [
          { key: 'Invoice.approve', sites: [{ file: 'src/main.ts', line: 5 }] },
          { key: 'summarize', sites: [{ file: 'src/panels.ts', line: 4 }] },
        ],
        // a namespace handed on whole reaches all its module declares: the reading says so
        gaps: [
          {
            file: 'src/main.ts',
            line: 7,
            reason:
              'uses the namespace `panels` whole: the reading counts everything its module declares as reached',
          },
        ],
      }),
    ],
    [
      'archive',
      expect.objectContaining({ status: 'read', scope: 'frontend', sharedWith: ['inbox'] }),
    ],
  ])
})
