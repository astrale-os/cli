/**
 * The Roles a Domain's release binds, read from its code without running it.
 */
import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { declaredRoles, roleSchemasOf } from './requirements'
import { newProject } from './syntax'

const roots: string[] = []
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

const CRM = 'crm.test'
const SHELL = 'shell.test'
const KERNEL = 'kernel.astrale.ai'

const schemas = roleSchemasOf(
  CRM,
  {
    origin: CRM,
    dependencies: { kernel: { origin: KERNEL }, shell: { origin: SHELL } },
    core: { nodes: { viewer: {}, agent: {}, manager: {} } },
  },
  [
    { origin: KERNEL, dependencies: {}, core: { nodes: { reader: {}, writer: {} } } },
    { origin: SHELL, dependencies: {}, core: { nodes: { 'profile.admin': {} } } },
  ],
)

const SCHEMA = `import { defineSchema, KernelSchema } from '@astrale-os/sdk/schema'
import { ShellSchema } from '@shell/schema'
export const CrmSchema = defineSchema('${CRM}', { dependencies: { kernel: KernelSchema, shell: ShellSchema } })
`

function read(domain: string, files: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'studio-requirements-'))
  roots.push(root)
  for (const [path, text] of Object.entries({
    'schema/index.ts': SCHEMA,
    'domain.ts': domain,
    ...files,
  })) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return declaredRoles(newProject(), join(root, 'domain.ts'), schemas)
}

const domainWith = (
  requirements: string,
  head = '',
) => `import { defineDomain, requirements } from '@astrale-os/sdk/domain'
import { K, schema as language } from '@astrale-os/sdk/schema'
import { CrmSchema } from './schema/index.js'
import runtime from './runtime.js'
${head}
const C = language.resolve(CrmSchema)
const viewer = C.core.nodes.viewer
const manager = C.core.nodes['manager']

export const domain = defineDomain({
  schema: CrmSchema,
  runtime,
  ${requirements}
})
export default domain
`

test('reads each Role it binds, its members and its granters, by the Core Node each names', () => {
  expect(
    read(
      domainWith(`requirements: requirements({
    roles: [
      { role: K.core.nodes.reader, members: [viewer], granters: [manager] },
      { role: K.core.nodes['writer'].ref, members: [requirements.domain] },
      { role: viewer, members: [C.core.nodes.agent], granters: [C.dependencies.shell.core.nodes['profile.admin']] },
      { role: manager, granters: [manager] },
    ],
    scopes: [{ on: K.classes.Domain, operations: ['read'] }],
  }),`),
    ),
  ).toEqual({
    status: 'declared',
    bindings: [
      {
        role: { origin: KERNEL, name: 'reader' },
        members: [{ kind: 'node', origin: CRM, name: 'viewer' }],
        granters: [{ kind: 'node', origin: CRM, name: 'manager' }],
      },
      {
        role: { origin: KERNEL, name: 'writer' },
        members: [{ kind: 'domain' }],
        granters: [],
      },
      {
        role: { origin: CRM, name: 'viewer' },
        members: [{ kind: 'node', origin: CRM, name: 'agent' }],
        granters: [{ kind: 'node', origin: SHELL, name: 'profile.admin' }],
      },
      {
        role: { origin: CRM, name: 'manager' },
        members: [],
        granters: [{ kind: 'node', origin: CRM, name: 'manager' }],
      },
    ],
  })
})

test('a Schema imported from a package is told by the only Schema with a Core Node of that name', () => {
  const roles = read(
    domainWith(
      `requirements: requirements({ roles: [{ role: S.core.nodes['profile.admin'], members: [requirements.domain] }] }),`,
      `import { ShellSchema } from '@shell/schema'
const S = language.resolve(ShellSchema)`,
    ),
  )
  expect(roles).toEqual({
    status: 'declared',
    bindings: [
      {
        role: { origin: SHELL, name: 'profile.admin' },
        members: [{ kind: 'domain' }],
        granters: [],
      },
    ],
  })
})

test('a Domain that requires nothing, or only scopes, binds no Role', () => {
  expect(read(domainWith(''))).toEqual({ status: 'declared', bindings: [] })
  expect(
    read(
      domainWith(
        `requirements: requirements({ scopes: [{ on: K.classes.Domain, operations: ['read'] }] }),`,
      ),
    ),
  ).toEqual({ status: 'declared', bindings: [] })
})

test('Roles kept in a const of their own module read the same', () => {
  expect(
    read(
      domainWith(`requirements: requirements({ roles }),`, `import { roles } from './roles.js'`),
      {
        'roles.ts': `import { requirements } from '@astrale-os/sdk/domain'
import { K } from '@astrale-os/sdk/schema'
export const roles = [{ role: K.core.nodes.reader, members: [requirements.domain] }]
`,
      },
    ),
  ).toEqual({
    status: 'declared',
    bindings: [
      { role: { origin: KERNEL, name: 'reader' }, members: [{ kind: 'domain' }], granters: [] },
    ],
  })
})

test('what Studio cannot read leaves the Roles unknown, and says why', () => {
  const spread = read(
    domainWith(
      `requirements: requirements({ roles: [...kernelRoles] }),`,
      `const kernelRoles = []`,
    ),
  )
  expect(spread).toEqual({
    status: 'unknown',
    reason: 'Its Roles are not written as a list Studio can read.',
  })
  const computed = read(
    domainWith(`requirements: requirements({ roles: [{ role: pick('reader') }] }),`),
  )
  expect(computed).toMatchObject({ status: 'unknown' })
  expect(computed.status === 'unknown' && computed.reason).toBe(
    "Studio can’t tell which Core Node pick('reader') is.",
  )
  const made = read(domainWith(`requirements: makeRequirements(),`))
  expect(made).toEqual({
    status: 'unknown',
    reason: 'Its requirements are not written as requirements({ … }).',
  })
  expect(declaredRoles(newProject(), null, schemas)).toMatchObject({ status: 'unknown' })
})
