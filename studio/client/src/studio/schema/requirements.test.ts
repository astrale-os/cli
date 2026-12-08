import type { DomainRequirements, RoleBinding } from '@shared/contracts/release'
import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { describe, expect, test } from 'bun:test'

import type { Scene } from '../scene/types'

import { projectRoles, requirementsIndex, withRequirements } from '../lenses/roles'
import { bundle, classRef, nodeClass } from './__tests__/fixture'
import {
  DOMAIN_HOLDER,
  opensRolePanel,
  REQUIREMENTS_UNKNOWN,
  requirementsOf,
  roleGraphOf,
  scopeEntriesOf,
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

  test('links each member to the Role it includes, and the granters to the Roles they grant', () => {
    const graph = roleGraphOf(desk(declared()))
    const agent = graph.byId.get('role.agent')!
    const manager = graph.byId.get('role.manager')!
    expect(agent.heldBy).toEqual([{ kind: 'node', id: 'role.manager' }])
    expect(agent.grantedBy).toEqual([{ kind: 'node', id: 'role.manager' }])
    expect(agent.includes).toEqual(['role.viewer'])
    expect(manager.includes).toEqual(['role.agent'])
    expect(manager.grants).toEqual(['role.agent'])
    expect(manager.grantedBy).toEqual([DOMAIN])
    expect(graph.domainHolds).toEqual([`role.${KERNEL}:core.graph.reader`])
    expect(graph.domainGrants).toEqual(['role.manager'])
  })

  test('names a holder that is not a Role an Identity, after the Roles', () => {
    const graph = roleGraphOf(
      desk(declared([{ role: own('agent'), members: [node(kernel('root'))], granters: [] }])),
    )
    expect(graph.nodes.map((role) => [role.id, role.bound, role.kind])).toEqual([
      ['role.agent', true, 'role'],
      [`role.${KERNEL}:core.root`, false, 'identity'],
    ])
  })

  test('is empty where the requirements are unknown', () => {
    expect(roleGraphOf(desk({ status: 'unknown', reason: 'Not a list.' })).nodes).toEqual([])
  })
})

describe('the scopes', () => {
  test('open what they are on where Studio reads it, else a page of their own', () => {
    const value = desk()
    const entries = scopeEntriesOf(value, [
      { kind: 'class', class: { origin: HOME, name: 'Ticket' }, operations: ['update', 'read'] },
      { kind: 'class', class: { origin: KERNEL, name: 'Identity' }, operations: ['read'] },
      { kind: 'call', callable: 'Ticket.escalate' },
      { kind: 'call', callable: `${KERNEL}:function.query` },
      { kind: 'class', class: { origin: HOME, name: 'Ticket' }, operations: ['delete'] },
    ])
    expect(entries).toEqual([
      {
        id: 'class.Ticket',
        label: 'Ticket',
        kind: 'class',
        operations: ['read', 'update', 'delete'],
      },
      {
        id: `scope.class.${KERNEL}:class.Identity`,
        label: 'Identity',
        origin: KERNEL,
        kind: 'class',
        operations: ['read'],
      },
      {
        id: 'function.Ticket.escalate',
        label: 'Ticket.escalate',
        kind: 'call',
        operations: ['call'],
      },
      {
        id: `scope.function.${KERNEL}:function.query`,
        label: 'query',
        origin: KERNEL,
        kind: 'call',
        operations: ['call'],
      },
    ])
    for (const entry of entries)
      expect(opensRolePanel(entry.id)).toBe(entry.id.startsWith('scope.'))
  })
})

describe('the Roles mode and the Index', () => {
  test('draws a card per Role, the installed Domain one where it holds or grants, a line per member', () => {
    const scene = projectRoles(desk(declared()))
    expect(scene.nodes.map((each) => each.id)).toEqual([
      DOMAIN_HOLDER,
      'role.agent',
      'role.manager',
      'role.viewer',
      `role.${KERNEL}:core.graph.reader`,
    ])
    expect(scene.links.map((link) => [link.from, link.to, link.label])).toEqual([
      [{ nodes: ['role.manager'] }, { nodes: ['role.agent'] }, 'includes'],
      [{ nodes: ['role.agent'] }, { nodes: ['role.viewer'] }, 'includes'],
      [{ nodes: [DOMAIN_HOLDER] }, { nodes: [`role.${KERNEL}:core.graph.reader`] }, 'includes'],
    ])
    const agent = scene.nodes.find((each) => each.id === 'role.agent')!
    expect(agent.badges?.map((badge) => [badge.glyph, badge.label])).toEqual([['grant', 'manager']])
    const reader = scene.nodes.find((each) => each.id === `role.${KERNEL}:core.graph.reader`)!
    expect([reader.tone, reader.sublabel]).toEqual(['muted', 'Kernel'])
    expect(scene.empty).toBeUndefined()
  })

  test('says why where the Roles cannot be read, never an empty graph', () => {
    const scene = projectRoles(desk({ status: 'unknown', reason: 'Not a list.' }))
    expect(scene.nodes).toEqual([])
    expect(scene.empty).toContain('Not a list.')
    expect(scene.index?.entries.map((entry) => [entry.id, entry.label, entry.icon])).toEqual([
      [REQUIREMENTS_UNKNOWN, 'Unknown', {}],
    ])
    // one word, not one Role: the heading counts nothing
    expect(scene.index?.groups).toEqual([
      { id: 'requirements.roles', label: 'Roles', uncounted: true },
    ])
  })

  test('lists the bound Roles, then the scopes with the operations they hold', () => {
    const listed = requirementsIndex(
      desk(
        declared(ROLES, [
          { kind: 'class', class: { origin: HOME, name: 'Ticket' }, operations: ['read'] },
          { kind: 'call', callable: `${KERNEL}:function.query` },
        ]),
      ),
    )
    expect(
      listed.entries.map((entry) => [entry.group, entry.id, entry.ops, entry.opsHeld]),
    ).toEqual([
      ['requirements.roles', 'role.agent', undefined, undefined],
      ['requirements.roles', 'role.manager', undefined, undefined],
      ['requirements.roles', 'role.viewer', undefined, undefined],
      ['requirements.roles', `role.${KERNEL}:core.graph.reader`, undefined, undefined],
      ['requirements.scopes', 'class.Ticket', ['read'], true],
      ['requirements.scopes', `scope.function.${KERNEL}:function.query`, ['call'], true],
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
