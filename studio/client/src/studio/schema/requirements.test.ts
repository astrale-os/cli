import type { DomainRequirements, RoleBinding } from '@shared/contracts/release'
import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { describe, expect, test } from 'bun:test'

import type { Scene } from '../scene/types'

import { projectRoles, requirementsIndex, withRequirements } from '../lenses/roles'
import { bundle, classRef, nodeClass } from './__tests__/fixture'
import {
  memberVerb,
  opensRolePanel,
  requirementsOf,
  roleGraphOf,
  scopeEntriesOf,
  scopeOf,
} from './requirements'

const HOME = 'local.example.dev'
const KERNEL = 'kernel.astrale.ai'
const own = (name: string) => ({ origin: HOME, name })
const kernel = (name: string) => ({ origin: KERNEL, name })
const node = (ref: { origin: string; name: string }) => ({ kind: 'node' as const, ...ref })
const DOMAIN = { kind: 'domain' as const }

const ROLES: RoleBinding[] = [
  { role: kernel('graph.reader'), members: [DOMAIN], granters: [] },
  { role: own('agent'), members: [node(own('manager'))], granters: [node(own('manager'))] },
  { role: own('manager'), members: [], granters: [DOMAIN] },
  { role: own('viewer'), members: [node(own('agent'))], granters: [] },
]

/** A Domain with a Role Class and three Role constants, its requirements read as given. */
function desk(requirements?: DomainRequirements, input: Partial<StudioSchemaBundle> = {}) {
  const Role = classRef(HOME, 'Role')
  const value = bundle(
    {
      Role: nodeClass('Role', {
        extendsRefs: [classRef(KERNEL, 'Role')],
        properties: { name: { type: 'string' } },
      }),
      Ticket: nodeClass('Ticket', { methods: { escalate: { name: 'escalate' } as never } }),
    },
    input,
  )
  const name = `${HOME}:class.Role.property.name`
  value.ir!.core = {
    nodes: Object.fromEntries(
      ['agent', 'manager', 'viewer'].map((slug) => [
        slug,
        {
          ref: { origin: HOME, kind: 'core' as const, name: slug },
          class: Role,
          properties: { [name]: slug },
        },
      ]),
    ),
    edges: [],
  }
  if (requirements) value.overlay = { ...value.overlay, requirements }
  return value
}

const declared = (
  roles: RoleBinding[] = ROLES,
  scopes: Extract<DomainRequirements, { status: 'declared' }>['scopes'] = [],
): DomainRequirements => ({ status: 'declared', roles, scopes })

describe('what a Domain requires', () => {
  test('is read from its code in Build, and unknown where the code was not read for it', () => {
    expect(requirementsOf(desk(declared()))).toEqual(declared())
    expect(requirementsOf(desk())).toEqual({
      status: 'unknown',
      reason: 'Studio has not read its requirements from its code.',
    })
  })

  test('is what the installed release says in Live, unknown where the instance records none', () => {
    const installed = { instance: 'local', origin: HOME }
    const release = { implemented: [], views: [], scopes: [], roles: ROLES }
    expect(requirementsOf(desk(undefined, { installed, release }))).toEqual(declared())
    expect(requirementsOf(desk(undefined, { installed }))?.status).toBe('unknown')
  })

  test('is nothing for the Kernel, which no release installs', () => {
    const value = desk(declared())
    value.ir!.domain = KERNEL
    expect(requirementsOf(value)).toBeUndefined()
  })
})

describe('the Roles graph', () => {
  test('lists the bound Roles, own before another Domain’s, each by its constant’s name', () => {
    const graph = roleGraphOf(desk(declared()))
    expect(graph.nodes.map((role) => [role.id, role.own, role.bound, role.kind])).toEqual([
      ['role.agent', true, true, 'role'],
      ['role.manager', true, true, 'role'],
      ['role.viewer', true, true, 'role'],
      [`role.${KERNEL}:core.graph.reader`, false, true, 'role'],
    ])
    expect(graph.byId.get('role.agent')?.label).toBe('agent')
  })

  test('names a holder that is not a Role an Identity, after the Roles', () => {
    const graph = roleGraphOf(
      desk(declared([{ role: own('agent'), members: [node(kernel('root'))], granters: [] }])),
    )
    expect(graph.nodes.map((role) => [role.id, role.bound, role.kind])).toEqual([
      ['role.agent', true, 'role'],
      [`role.${KERNEL}:core.root`, false, 'identity'],
    ])
    expect(memberVerb(graph, { kind: 'node', id: `role.${KERNEL}:core.root` })).toBe('holds')
  })

  test('draws a line from each member: a Role includes the Role, the installed Domain holds it', () => {
    const links = projectRoles(desk(declared())).links
    expect(links.map((link) => [link.from.nodes[0], link.label, link.to.nodes[0]])).toEqual([
      ['role.manager', 'includes', 'role.agent'],
      ['role.agent', 'includes', 'role.viewer'],
      ['roles.domain', 'holds', `role.${KERNEL}:core.graph.reader`],
    ])
  })
})

describe('the scopes', () => {
  test('each opens its own page, and names what it is on where Studio reads it', () => {
    const value = desk(
      declared(
        [],
        [
          {
            kind: 'class',
            class: { origin: HOME, name: 'Ticket' },
            operations: ['update', 'read'],
          },
          { kind: 'class', class: { origin: KERNEL, name: 'Identity' }, operations: ['read'] },
          { kind: 'call', callable: 'Ticket.escalate' },
          { kind: 'call', callable: `${KERNEL}:function.query` },
          { kind: 'class', class: { origin: HOME, name: 'Ticket' }, operations: ['delete'] },
        ],
      ),
    )
    const requirements = requirementsOf(value)
    const entries = scopeEntriesOf(
      value,
      requirements?.status === 'declared' ? requirements.scopes : [],
    )
    // a Class's scopes are one entry, its operations in their order
    expect(
      entries.map((entry) => [entry.id, entry.target, entry.origin, entry.operations]),
    ).toEqual([
      ['scope.class.Ticket', 'class.Ticket', undefined, ['read', 'update', 'delete']],
      [`scope.class.${KERNEL}:class.Identity`, undefined, KERNEL, ['read']],
      ['scope.function.Ticket.escalate', 'function.Ticket.escalate', undefined, ['call']],
      [`scope.function.${KERNEL}:function.query`, undefined, KERNEL, ['call']],
    ])
    for (const entry of entries) {
      expect(opensRolePanel(entry.id)).toBe(true)
      expect(scopeOf(value, entry.id)).toEqual(entry)
    }
  })
})

describe('the Roles mode and the Index', () => {
  test('lists the bound Roles, then the scopes with the operations they hold', () => {
    const listed = requirementsIndex(
      desk(
        declared(ROLES, [
          { kind: 'class', class: { origin: HOME, name: 'Ticket' }, operations: ['read'] },
          { kind: 'call', callable: `${KERNEL}:function.query` },
        ]),
      ),
    )
    expect(listed.entries.map((entry) => [entry.group, entry.opsHeld])).toEqual([
      ...ROLES.map(() => ['requirements.roles', undefined]),
      ['requirements.scopes', true],
      ['requirements.scopes', true],
    ])
    // a Class wears its glyph; a function, whose kind nothing tells, none
    expect(listed.entries.slice(-2).map((entry) => entry.icon)).toEqual([{ glyph: 'class' }, {}])
  })

  test('adds them after the rules in the Rules Index, and nothing for a Domain that requires nothing', () => {
    const rules: Scene = {
      key: 'rules',
      nodes: [],
      links: [],
      groups: [],
      folded: [],
      index: { groups: [{ id: 'policies', label: 'Policies' }], entries: [], empty: 'No rule.' },
    }
    const shown = withRequirements(rules, desk(declared()))
    expect(shown.index?.groups.map((group) => group.id)).toEqual([
      'policies',
      'requirements.roles',
      'requirements.scopes',
    ])
    // the rules' own word stays, read above them
    expect(shown.index?.empty).toBe('No rule.')
    expect(withRequirements(rules, desk(declared([], [])))).toBe(rules)
  })
})
