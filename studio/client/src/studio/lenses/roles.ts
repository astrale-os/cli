/**
 * Roles, a mode of the Rules lens: the Roles a Domain's release binds, as a small graph. One card
 * per Role: the Domain's own in the Policies' hue, marked as a Role; another Domain's (the
 * Kernel's, a dependency's) quiet, marked by that Domain, its name read after it. A line from each
 * member to the Role it is a member of, named as `memberVerb` says: a Role includes it
 * (`member includes guest`), the installed Domain, a card of its own where it is a member, or an
 * Identity holds it. Who may grant a Role is a small stamp on its card, lighter than a line. Each
 * Role counts the rules that check it.
 *
 * The Index lists what the Domain requires (`requirementsIndex`), in this mode as under Rules: its
 * Roles, then its scopes, each with the operations it holds; each opens its own page. Where the
 * requirements cannot be read the canvas and the Index say so, never an empty graph.
 */

import type { StudioSchemaBundle } from '@shared/contracts/schema'

import type {
  Scene,
  SceneBadge,
  SceneEntry,
  SceneGroup,
  SceneLink,
  SceneNode,
} from '../scene/types'

import { domainIconOf } from '../domain-icon'
import { domainName } from '../project/words'
import {
  allowsOf,
  DOMAIN_HOLDER,
  type GraphHolder,
  memberVerb,
  REQUIREMENTS_UNKNOWN,
  requirementsOf,
  type RoleGraph,
  type RoleNode,
  roleGraphOf,
  scopeEntriesOf,
} from '../schema/requirements'

const ROLES_GROUP = 'requirements.roles'
const SCOPES_GROUP = 'requirements.scopes'

const cache = new WeakMap<StudioSchemaBundle, Scene>()

/** The Roles graph of the bundle's Domain. */
export function projectRoles(bundle: StudioSchemaBundle): Scene {
  const cached = cache.get(bundle)
  if (cached) return cached
  const home = bundle.ir?.domain ?? ''
  const requirements = requirementsOf(bundle)
  const graph = roleGraphOf(bundle)
  const key = ['roles', bundle.domainId, bundle.renderFingerprint].join(':')
  const nodes: SceneNode[] = graph.nodes.map((role) => roleCard(bundle, graph, role))
  const links: SceneLink[] = []
  const holderId = (holder: GraphHolder) => (holder.kind === 'domain' ? DOMAIN_HOLDER : holder.id)
  for (const role of graph.nodes)
    for (const member of role.heldBy) {
      const verb = memberVerb(graph, member)
      links.push({
        id: `${verb}.${holderId(member)}>${role.id}`,
        opens: role.id,
        kind: verb,
        label: verb,
        from: { nodes: [holderId(member)] },
        to: { nodes: [role.id] },
        directed: true,
        tone: 'who',
      })
    }
  if (graph.domainHolds.length > 0 || graph.domainGrants.length > 0) {
    const svg = domainIconOf(bundle)
    nodes.unshift({
      id: DOMAIN_HOLDER,
      kind: 'domain',
      shape: 'card',
      label: domainName(home),
      subtitle: 'this Domain, installed',
      icon: { domain: { origin: home, ...(svg ? { svg } : {}) } },
      ...grantsBadge(graph, graph.domainGrants),
    })
  }
  const scene: Scene = {
    key,
    nodes,
    links,
    groups: [],
    folded: [],
    linkNames: 'rest',
    index: requirementsIndex(bundle),
    ...(nodes.length === 0
      ? {
          empty:
            requirements?.status === 'unknown'
              ? `Studio can’t tell which Roles ${domainName(home)} binds. ${requirements.reason}`
              : `${domainName(home)} binds no Role.`,
        }
      : {}),
  }
  cache.set(bundle, scene)
  return scene
}

function roleCard(bundle: StudioSchemaBundle, graph: RoleGraph, role: RoleNode): SceneNode {
  const { policies, sites } = allowsOf(bundle, role.path)
  const rules = policies.length + sites.length
  const counts =
    rules > 0
      ? {
          counts: [
            {
              label: rules === 1 ? 'rule' : 'rules',
              value: rules,
              glyph: 'policy' as const,
              tone: 'who' as const,
            },
          ],
        }
      : {}
  const badges = grantBadge(graph, role)
  if (role.own)
    return {
      id: role.id,
      kind: role.kind,
      shape: 'card',
      label: role.label,
      icon: { glyph: role.kind === 'role' ? 'role' : 'identity' },
      tone: 'who',
      ...counts,
      ...badges,
    }
  return {
    id: role.id,
    kind: `imported ${role.kind}`,
    shape: 'card',
    label: role.label,
    sublabel: domainName(role.origin),
    icon: { domain: { origin: role.origin } },
    tone: 'muted',
    ...counts,
    ...badges,
  }
}

/** A stamp on the Domain's card: the Roles it may grant, by name while there are few. */
function grantsBadge(graph: RoleGraph, grants: readonly string[]): { badges?: SceneBadge[] } {
  if (grants.length === 0) return {}
  const names = grants.map((id) => graph.byId.get(id)?.label ?? id)
  return {
    badges: [
      {
        label: names.length <= 2 ? `grants ${names.join(', ')}` : `grants ${names.length} Roles`,
        glyph: 'grant',
        tone: 'muted',
        title: `It may grant and revoke ${names.join(', ')}.`,
      },
    ],
  }
}

/** A stamp on a card: who may grant it, by name while there are few. */
function grantBadge(graph: RoleGraph, role: RoleNode): { badges?: SceneBadge[] } {
  if (role.grantedBy.length === 0) return {}
  const names = role.grantedBy.map((holder) =>
    holder.kind === 'domain' ? 'this Domain' : (graph.byId.get(holder.id)?.label ?? holder.id),
  )
  return {
    badges: [
      {
        label: names.length <= 2 ? names.join(', ') : `${names.length} granters`,
        glyph: 'grant',
        tone: 'muted',
        title: `${names.join(', ')} may grant and revoke ${role.label}.`,
      },
    ],
  }
}

/**
 * What the Index lists of what the Domain requires: its Roles, then its scopes, each section left
 * out while it holds nothing; one row saying so where they cannot be read.
 */
export function requirementsIndex(bundle: StudioSchemaBundle): {
  groups: SceneGroup[]
  entries: SceneEntry[]
} {
  const home = bundle.ir?.domain
  const requirements = requirementsOf(bundle)
  if (!home || !requirements) return { groups: [], entries: [] }
  const groups: SceneGroup[] = [
    { id: ROLES_GROUP, label: 'Roles' },
    { id: SCOPES_GROUP, label: 'Scopes' },
  ]
  if (requirements.status === 'unknown')
    return {
      groups: [{ id: ROLES_GROUP, label: 'Roles', uncounted: true }],
      entries: [
        {
          id: REQUIREMENTS_UNKNOWN,
          label: 'Unknown',
          title: requirements.reason,
          icon: {},
          group: ROLES_GROUP,
          quiet: true,
        },
      ],
    }
  const roles: SceneEntry[] = roleGraphOf(bundle)
    .nodes.filter((role) => role.bound)
    .map((role) => ({
      id: role.id,
      label: role.label,
      ...(role.own ? { icon: { glyph: 'role' as const }, tone: 'who' as const } : {}),
      ...(role.own
        ? {}
        : { sublabel: domainName(role.origin), icon: { domain: { origin: role.origin } } }),
      group: ROLES_GROUP,
    }))
  const scopes: SceneEntry[] = scopeEntriesOf(bundle, requirements.scopes).map((scope) => ({
    id: scope.id,
    label: scope.label,
    ...(scope.origin ? { sublabel: domainName(scope.origin) } : {}),
    // a function, whose kind the requirements don't tell, wears none: its call mark says it
    icon: scope.kind === 'class' ? { glyph: 'class' as const } : {},
    ops: scope.operations,
    opsHeld: true as const,
    title: `${domainName(home)} holds ${scope.operations.join(', ')} on ${scope.label}.`,
    group: SCOPES_GROUP,
  }))
  return { groups, entries: [...roles, ...scopes] }
}

/**
 * The Rules Scene with what the Domain requires listed after its rules in the Index. Where no rule
 * is listed, the Index still says so above them.
 */
export function withRequirements(scene: Scene, bundle: StudioSchemaBundle): Scene {
  const listed = requirementsIndex(bundle)
  const index = scene.index
  if (listed.entries.length === 0 || !index) return scene
  return {
    ...scene,
    index: {
      ...index,
      groups: [...index.groups, ...listed.groups],
      entries: [...index.entries, ...listed.entries],
    },
  }
}
