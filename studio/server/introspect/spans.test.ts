import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { buildSourceSpans } from './spans'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function domainOf(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'studio-spans-'))
  roots.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

test('a constant spans where its values are written, however the core map names it', () => {
  const root = domainOf({
    'schema/constants/model.ts': `import { core } from '@astrale-os/sdk/schema'

/** The model every chat starts on. */
export const flagship = core.node(Model, {
  name: 'Flagship',
})
`,
    'schema/constants/roles.ts': `import { core } from '@astrale-os/sdk/schema'

const role = (name: string) => core.node(Role, { name })

export const roles = {
  reader: role('reader'),
  maintainer: role('maintainer'),
}
`,
    'schema/schema.ts': `import { defineSchema } from '@astrale-os/sdk/schema'

import { flagship } from './constants/model'
import { roles } from './constants/roles'

const house = core.node(Company, { name: 'House' })

export const schema = defineSchema('docs.example.dev', {
  name: 'Docs',
  classes: {},
  core: {
    nodes: {
      ...roles,
      'flag-ship': flagship,
      house,
      lost: elsewhere,
    },
  },
})
`,
  })
  const spans = buildSourceSpans({ ir: null, domainRoot: root, schemaDir: join(root, 'schema') })
  expect(spans['constant.flag-ship']).toEqual({
    file: 'schema/constants/model.ts',
    startLine: 4,
    endLine: 6,
    doc: 'The model every chat starts on.',
  })
  expect(spans['constant.reader']).toMatchObject({
    file: 'schema/constants/roles.ts',
    startLine: 6,
    endLine: 6,
  })
  expect(spans['constant.maintainer']).toMatchObject({ startLine: 7 })
  expect(spans['constant.house']).toMatchObject({ file: 'schema/schema.ts', startLine: 6 })
  // a value it cannot follow: the map's own entry
  expect(spans['constant.lost']).toMatchObject({ file: 'schema/schema.ts', startLine: 16 })
})

test('a rule spans where it is written, keyed by its site; an unwritten one has none', () => {
  const root = domainOf({
    'schema/methods/settle.ts': `import { method } from '@astrale-os/sdk/schema'

export const settle = method({
  auth: 'authorized',
  policy: ({ check, self }) => check(mayManage, self),
})
`,
    'schema/schema.ts': `import { defineSchema, edgeClass, func, method, nodeClass } from '@astrale-os/sdk/schema'

import { settle } from './methods/settle'

export const Invoice = nodeClass({
  policies: {
    read: ({ check, self }) => check(mayRead, self),
    traverse: true,
  },
  methods: {
    settle,
    remind: method({ auth: 'authorized' }),
  },
})

export const BilledTo = edgeClass.directed({
  policies: { read: true },
  source: { as: 'invoice', accepts: [Invoice] },
  target: { as: 'party', accepts: [Invoice] },
})

export const exportLedger = func({
  auth: 'authorized',
  policy: false,
})

export const schema = defineSchema('billing.example.dev', {
  name: 'Billing',
  classes: { Invoice, BilledTo },
  functions: { exportLedger },
})
`,
  })
  const spans = buildSourceSpans({ ir: null, domainRoot: root, schemaDir: join(root, 'schema') })
  expect(spans['class.Invoice#read']).toMatchObject({ file: 'schema/schema.ts', startLine: 7 })
  expect(spans['class.Invoice#traverse']).toMatchObject({ startLine: 8, endLine: 8 })
  expect(spans['class.Invoice#create']).toBeUndefined()
  expect(spans['class.Invoice.method.settle#call']).toMatchObject({
    file: 'schema/methods/settle.ts',
    startLine: 5,
  })
  expect(spans['class.Invoice.method.remind#call']).toBeUndefined()
  // an Edge's rules sit on its Class site, as the Rules lens names them
  expect(spans['class.BilledTo#read']).toMatchObject({ startLine: 17 })
  expect(spans['function.exportLedger#call']).toMatchObject({ startLine: 24 })
})
