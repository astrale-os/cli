/**
 * What a Domain's release requires of the instance: the Roles it binds and the scopes it asks
 * (`requirements({ roles, scopes })`). In Build they are read from its code (`overlay.requirements`);
 * for a Domain whose code is not held, a Publication or a Domain an instance runs, they are what its
 * release says (`release`). Where neither can be read they are `unknown`, with the reason: never
 * none, which reads as a Domain that requires nothing.
 *
 * The Roles are read as a small graph: one entry per Core Node named as a Role or a holder, each
 * Role linked from each member, which includes it where the member is a Role and holds it where it
 * is the installed Domain or an Identity; and, per Role, the rules it allows its holders past, those
 * that check it. A scope is held by the installed Domain alone, and allows it, acting for a caller,
 * past the rule of each operation it holds on its target. Pure: nothing here draws.
 */

import type {
  CoreNodeRef,
  DomainRequirements,
  ReleaseScope,
  RoleHolder,
} from '@shared/contracts/release'
import type { StudioSchemaBundle } from '@shared/contracts/schema'
import type { IrClassRef } from '@shared/schema/identity'

import { KERNEL_ORIGIN } from '@shared/contracts/project'
import { noCodeOf } from '@shared/contracts/source'

import type { RuleOp } from '../scene/types'

import { type PolicyRule, type RuleReading, type RuleSite, rulesOf, ruleView } from '../rules/model'
import { constantsOf } from './constants'
import { foreignCallableOf } from './definitions'
import { lineage, resolveClass } from './inheritance'

/** The selection id of the installed Domain, as a holder of the Roles it is a member of. */
export const DOMAIN_HOLDER = 'roles.domain'
/** The selection id that says why the requirements cannot be read. */
export const REQUIREMENTS_UNKNOWN = 'roles.unknown'
/** `scope.<target>`: a scope's page, `<target>` what it is on (`class.Ticket`, `function.query`). */
export const SCOPE_PAGE = 'scope.'

/** `role.<slug>` for the Domain's own, `role.<origin>:core.<slug>` for another Domain's. */
const roleIdOf = (ref: CoreNodeRef, home: string) =>
  ref.origin === home ? `role.${ref.name}` : `role.${ref.origin}:core.${ref.name}`

/** Whether a selection id opens the requirements' panel: a Role, the Domain as a holder, a scope, or the unknown. */
export const opensRolePanel = (id: string) =>
  id.startsWith('role.') ||
  id.startsWith(SCOPE_PAGE) ||
  id === DOMAIN_HOLDER ||
  id === REQUIREMENTS_UNKNOWN

/**
 * What the bundle's Domain requires; undefined where nothing can be required: no Schema read, or
 * the Kernel, which no release installs.
 */
export function requirementsOf(bundle: StudioSchemaBundle): DomainRequirements | undefined {
  const ir = bundle.ir
  if (!ir || ir.domain === KERNEL_ORIGIN) return undefined
  const noCode = noCodeOf(bundle)
  if (noCode === undefined)
    return (
      bundle.overlay.requirements ?? {
        status: 'unknown',
        reason: 'Studio has not read its requirements from its code.',
      }
    )
  if (bundle.release)
    return { status: 'declared', roles: bundle.release.roles, scopes: bundle.release.scopes }
  return {
    status: 'unknown',
    reason:
      noCode === 'published'
        ? 'Studio couldn’t read the release its deployment serves.'
        : 'Studio couldn’t read what the instance recorded of its release.',
  }
}

/** A holder as the graph names it: the installed Domain, or a Core Node by its selection id. */
export type GraphHolder = { kind: 'domain' } | { kind: 'node'; id: string }

/** One Core Node the requirements name, as a Role or a holder of one. */
export interface RoleNode {
  /** `roleIdOf` */
  id: string
  origin: string
  /** its slug */
  name: string
  /** `<origin>:core.<slug>`, as a rule names it */
  path: string
  /** what a reader calls it: the Domain's own by its name or title, another's by its slug */
  label: string
  own: boolean
  /** a Role (its Class is or extends Kernel `Role`, or the release binds it as one), else an Identity */
  kind: 'role' | 'identity'
  /** the release binds it as a Role */
  bound: boolean
  /** its members: each holder of one holds it */
  heldBy: GraphHolder[]
  /** who may grant and revoke it */
  grantedBy: GraphHolder[]
  /** the Roles it is a member of, by id: it includes each, or holds each where it is an Identity */
  includes: string[]
  /** the Roles it may grant, by id */
  grants: string[]
}

export interface RoleGraph {
  /** the Roles bound first, the Domain's own before another's, then the other holders */
  nodes: RoleNode[]
  byId: ReadonlyMap<string, RoleNode>
  /** the Roles the installed Domain is a member of, by id */
  domainHolds: string[]
  /** the Roles the installed Domain may grant, by id */
  domainGrants: string[]
}

const graphs = new WeakMap<StudioSchemaBundle, RoleGraph>()
const NO_GRAPH: RoleGraph = { nodes: [], byId: new Map(), domainHolds: [], domainGrants: [] }

/** The Roles the bundle's Domain binds, as a graph; none where they are unknown. */
export function roleGraphOf(bundle: StudioSchemaBundle): RoleGraph {
  const requirements = requirementsOf(bundle)
  const home = bundle.ir?.domain
  if (!home || requirements?.status !== 'declared' || requirements.roles.length === 0)
    return NO_GRAPH
  const cached = graphs.get(bundle)
  if (cached) return cached
  const constants = constantsOf(bundle).byId
  const byId = new Map<string, RoleNode>()
  const nodeOf = (ref: CoreNodeRef): RoleNode => {
    const id = roleIdOf(ref, home)
    let node = byId.get(id)
    if (!node) {
      const own = ref.origin === home
      const constant = own ? constants.get(`constant.${ref.name}`) : undefined
      node = {
        id,
        origin: ref.origin,
        name: ref.name,
        path: `${ref.origin}:core.${ref.name}`,
        label: constant?.label ?? ref.name,
        own,
        kind: isRoleNode(bundle, ref) ? 'role' : 'identity',
        bound: false,
        heldBy: [],
        grantedBy: [],
        includes: [],
        grants: [],
      }
      byId.set(id, node)
    }
    return node
  }
  const domainHolds: string[] = []
  const domainGrants: string[] = []
  const holderOf = (holder: RoleHolder): GraphHolder =>
    holder.kind === 'domain' ? holder : { kind: 'node', id: nodeOf(holder).id }
  for (const binding of requirements.roles) {
    const role = nodeOf(binding.role)
    role.bound = true
    role.kind = 'role'
    for (const member of binding.members) {
      const holder = holderOf(member)
      if (!role.heldBy.some((each) => sameHolder(each, holder))) role.heldBy.push(holder)
      if (holder.kind === 'domain') pushOnce(domainHolds, role.id)
      else pushOnce(byId.get(holder.id)!.includes, role.id)
    }
    for (const granter of binding.granters) {
      const holder = holderOf(granter)
      if (!role.grantedBy.some((each) => sameHolder(each, holder))) role.grantedBy.push(holder)
      if (holder.kind === 'domain') pushOnce(domainGrants, role.id)
      else pushOnce(byId.get(holder.id)!.grants, role.id)
    }
  }
  // the Roles bound first, the Domain's own before another's; then the holders it names besides
  const nodes = [...byId.values()].sort(
    (a, b) => Number(b.bound) - Number(a.bound) || Number(b.own) - Number(a.own),
  )
  const graph = { nodes, byId, domainHolds, domainGrants }
  graphs.set(bundle, graph)
  return graph
}

/**
 * How a member stands to a Role it is a member of, as its line and both pages say it: a Role
 * includes it (inheritance); the installed Domain or an Identity holds it.
 */
export const memberVerb = (graph: RoleGraph, member: GraphHolder): 'includes' | 'holds' =>
  member.kind === 'node' && graph.byId.get(member.id)?.kind === 'role' ? 'includes' : 'holds'

const sameHolder = (a: GraphHolder, b: GraphHolder) =>
  a.kind === b.kind && (a.kind === 'domain' || a.id === (b as { id: string }).id)

const pushOnce = (list: string[], id: string) => {
  if (!list.includes(id)) list.push(id)
}

/** Whether a Core Node's Class is or extends Kernel `Role`, as far as the bundle tells. */
function isRoleNode(bundle: StudioSchemaBundle, ref: CoreNodeRef): boolean {
  const owner = bundle.ir?.domain === ref.origin ? bundle.ir.core.nodes[ref.name]?.class : undefined
  if (!owner) return false
  return lineage(bundle, owner).has(`${KERNEL_ORIGIN}:class.Role`)
}

/** The rules a Role allows its holders past: the Policies whose rule names it, and the sites whose own rule does. */
interface RoleAllows {
  policies: PolicyRule[]
  sites: RuleSite[]
}

const allows = new WeakMap<StudioSchemaBundle, Map<string, RoleAllows>>()
const ALLOWS_NOTHING: RoleAllows = { policies: [], sites: [] }

/** The rules of the Domain that check the Core Node at `path` (`<origin>:core.<slug>`). */
export function allowsOf(bundle: StudioSchemaBundle, path: string): RoleAllows {
  let byPath = allows.get(bundle)
  if (!byPath) {
    byPath = new Map()
    const rules = rulesOf(bundle)
    const entry = (named: string) => {
      let found = byPath!.get(named)
      if (!found) byPath!.set(named, (found = { policies: [], sites: [] }))
      return found
    }
    for (const policy of [...rules.policies, ...rules.imported])
      for (const named of nodePaths(policy.reading)) entry(named).policies.push(policy)
    for (const site of rules.sites)
      for (const named of nodePaths(site.reading)) entry(named).sites.push(site)
    allows.set(bundle, byPath)
  }
  return byPath.get(path) ?? ALLOWS_NOTHING
}

/** The Core Nodes a rule names, by path; none for one that cannot be read. */
function nodePaths(reading: RuleReading): Set<string> {
  if (reading.status !== 'read') return new Set()
  return new Set(
    ruleView(reading.rule).names.flatMap((name) => (name.kind === 'node' ? [name.path] : [])),
  )
}

/** A scope as the Index lists it and its page reads it. */
export interface ScopeEntry {
  /** `scope.<target>`: its page */
  id: string
  /** What it is on, by selection id, where Studio can open it: the Class, the Method or function. */
  target?: string
  /** the Class's name, or the callable's (`Ticket.escalate`, `query`) */
  label: string
  /** the Domain that declares it, when another one does */
  origin?: string
  kind: 'class' | 'call'
  /** the operations it holds, as its marks draw them */
  operations: RuleOp[]
}

const OPERATIONS: readonly RuleOp[] = ['read', 'traverse', 'create', 'update', 'delete', 'call']
const opsOf = (named: readonly string[]): RuleOp[] =>
  OPERATIONS.filter((operation) => named.includes(operation))

/** The scopes, one per thing they are on, in the order the requirements ask them. */
export function scopeEntriesOf(
  bundle: StudioSchemaBundle,
  scopes: readonly ReleaseScope[],
): ScopeEntry[] {
  const byId = new Map<string, ScopeEntry>()
  for (const scope of scopes) {
    const entry = scopeEntryOf(bundle, scope)
    const held = byId.get(entry.id)
    if (held) held.operations = opsOf([...held.operations, ...entry.operations])
    else byId.set(entry.id, entry)
  }
  return [...byId.values()]
}

/** The scope a selection id (`scope.<target>`) names among those the Domain asks. */
export function scopeOf(bundle: StudioSchemaBundle, id: string): ScopeEntry | undefined {
  if (!id.startsWith(SCOPE_PAGE)) return undefined
  const requirements = requirementsOf(bundle)
  return requirements?.status === 'declared'
    ? scopeEntriesOf(bundle, requirements.scopes).find((each) => each.id === id)
    : undefined
}

/**
 * Where a scope is checked, one place per operation it holds: the rule of that operation on its
 * target, by the site's id where that rule is the Domain's own (`class.Ticket#read`).
 */
export function scopeChecks(
  bundle: StudioSchemaBundle,
  scope: ScopeEntry,
): { op: RuleOp; site?: string }[] {
  const own = new Set(rulesOf(bundle).sites.map((site) => site.id))
  const target = scope.target
  const method = target ? /^function\.([^.:]+)\.([^.]+)$/.exec(target) : null
  const siteOf = (op: RuleOp) =>
    !target
      ? undefined
      : op !== 'call'
        ? `${target}#${op}`
        : method
          ? `class.${method[1]}.method.${method[2]}#call`
          : `${target}#call`
  return scope.operations.map((op) => {
    const site = siteOf(op)
    return site && own.has(site) ? { op, site } : { op }
  })
}

function scopeEntryOf(bundle: StudioSchemaBundle, scope: ReleaseScope): ScopeEntry {
  const home = bundle.ir?.domain ?? ''
  if (scope.kind === 'class') {
    const own = scope.class.origin === home
    const target = own
      ? `class.${scope.class.name}`
      : `class.${scope.class.origin}:class.${scope.class.name}`
    const ref: IrClassRef = { origin: scope.class.origin, kind: 'class', name: scope.class.name }
    return {
      id: `${SCOPE_PAGE}${target}`,
      ...(resolveClass(bundle, ref) ? { target } : {}),
      label: scope.class.name,
      ...(own ? {} : { origin: scope.class.origin }),
      kind: 'class',
      operations: opsOf(scope.operations),
    }
  }
  // `<origin>:class.<Class>.<method>` or `<origin>:function.<name>` for another Domain's
  const foreign = /^([^:]+):(?:class\.(.+)|function\.(.+))$/.exec(scope.callable)
  const target = `function.${scope.callable}`
  return {
    id: `${SCOPE_PAGE}${target}`,
    ...(callableOpens(bundle, scope.callable) ? { target } : {}),
    label: foreign ? (foreign[2] ?? foreign[3]!) : scope.callable,
    ...(foreign ? { origin: foreign[1]! } : {}),
    kind: 'call',
    operations: ['call'],
  }
}

/** Whether the Inspector reads the callable keyed `key`: the Domain's own, or a Method it imports. */
function callableOpens(bundle: StudioSchemaBundle, key: string): boolean {
  const ir = bundle.ir
  if (!ir) return false
  const foreign = foreignCallableOf(key)
  if (foreign) return resolveClass(bundle, foreign.ref)?.methods[foreign.method] !== undefined
  if (key.includes(':')) return false
  const dot = key.indexOf('.')
  return dot < 0
    ? ir.functions[key] !== undefined
    : ir.classes[key.slice(0, dot)]?.methods[key.slice(dot + 1)] !== undefined
}
