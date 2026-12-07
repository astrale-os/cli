/**
 * The Structure lens's constants: what the Domain ships with its Schema, as data. The Classes
 * that have constants stand on the left; each constant is a node of its own, joined to its Class
 * by a quiet line; the Edges the Domain ships between constants are drawn between them. The
 * Index lists the constants alone, by Class, each by its name.
 *
 * A constant is data, not structure: a solid pill of the core's hue (`datum`), so it never reads
 * as a Class.
 */

import type { StudioSchemaBundle } from '@shared/contracts/schema'

import type { Scene, SceneEntry, SceneGroup, SceneLink, SceneNode } from '../scene/types'

import { domainName } from '../project/words'
import { type Constant, constantsOf } from '../schema/constants'
import { resolveClass } from '../schema/inheritance'
import { moduleHues, moduleOfMember } from '../schema/modules'
import { classIcon } from './structure'

/** The deepest column a chain of constants reaches: past it, the rest stands in the last. */
const DEEPEST = 4

/** The Domain's constants as a Scene: their Classes, each constant, the Edges between them. */
export function projectConstants(bundle: StudioSchemaBundle): Scene {
  const ir = bundle.ir!
  const { constants, links: shipped } = constantsOf(bundle)
  const hues = moduleHues(bundle)
  const classes = new Map<string, { constant: Constant; count: number }>()
  for (const constant of constants) {
    const seen = classes.get(constant.classTarget)
    classes.set(constant.classTarget, {
      constant: seen?.constant ?? constant,
      count: (seen?.count ?? 0) + 1,
    })
  }

  const drawnLinks = shipped.filter(
    (link) => link.from.kind === 'constant' && link.to.kind === 'constant',
  )
  const depth = depthsOf(
    constants.map((constant) => constant.id),
    drawnLinks.map((link) => [endId(link.from), endId(link.to)] as const),
  )

  const classNodes: SceneNode[] = [...classes].map(([target, { constant, count }]) => {
    const ref = constant.classRef
    const own = ref.origin === ir.domain
    const member = resolveClass(bundle, ref)
    return {
      id: target,
      kind: own ? 'class' : 'imported class',
      shape: 'card',
      label: ref.name,
      ...(own ? {} : { sublabel: domainName(ref.origin) }),
      ...classIcon(bundle, ref, member),
      tone: own ? 'node' : 'muted',
      counts: [
        {
          label: count === 1 ? 'constant' : 'constants',
          value: count,
          glyph: 'constant',
          tone: 'core',
        },
      ],
      column: 0,
    }
  })

  // Each constant stands right of its Class, further along each chain of Edges it ships.
  const constantNodes: SceneNode[] = constants.map((constant) => ({
    id: constant.id,
    kind: 'constant',
    shape: 'pill',
    label: constant.label,
    icon: { glyph: 'constant', title: 'Constant' },
    tone: 'core',
    datum: true,
    column: 1 + (depth.get(constant.id) ?? 0),
  }))

  const links: SceneLink[] = [
    ...constants.map((constant): SceneLink => ({
      id: `of:${constant.id}`,
      opens: constant.id,
      kind: 'constant of',
      label: '',
      from: { nodes: [constant.classTarget] },
      to: { nodes: [constant.id] },
      directed: false,
      tone: 'core',
      dashed: true,
    })),
    ...drawnLinks.map((link): SceneLink => ({
      id: link.id,
      opens: endId(link.from),
      kind: 'constant link',
      label: link.name,
      from: { nodes: [endId(link.from)] },
      to: { nodes: [endId(link.to)] },
      directed: resolveClass(bundle, link.relation)?.orientation !== 'undirected',
      tone: 'edge',
    })),
  ]

  // The Index lists the constants alone, under their Class, each by its name.
  const groups: SceneGroup[] = classNodes.map((node) => {
    const module = node.kind === 'class' ? moduleOfMember(bundle, 'class', node.label) : undefined
    const hue = module === undefined ? undefined : hues.get(module)
    return {
      id: node.id,
      label: node.label,
      ...(node.sublabel ? { caption: node.sublabel } : {}),
      ...(hue === undefined ? {} : { hue }),
    }
  })
  const entries: SceneEntry[] = constants.map((constant) => ({
    id: constant.id,
    label: constant.label,
    ...(constant.label === constant.slug ? {} : { title: `${constant.label} · ${constant.slug}` }),
    group: constant.classTarget,
    tone: 'core',
    icon: { glyph: 'constant', title: 'Constant' },
  }))

  return {
    key: ['constants', bundle.domainId, bundle.renderFingerprint].join(':'),
    nodes: [...classNodes, ...constantNodes],
    links,
    groups: [],
    folded: [],
    linkNames: 'rest',
    lineWeight: 'thin',
    index: {
      groups,
      entries,
      empty: 'The Domain ships no constant.',
    },
    ...(constants.length === 0 ? { empty: 'The Domain ships no constant.' } : {}),
  }
}

/** Whether the Domain ships any constant: what shows the Constants toggle. */
export function hasConstants(bundle: StudioSchemaBundle): boolean {
  return constantsOf(bundle).constants.length > 0
}

const endId = (end: { kind: 'constant'; id: string } | { kind: 'other' }) =>
  end.kind === 'constant' ? end.id : ''

/** How far down a chain of shipped Edges each constant stands, cycles cut, at most `DEEPEST`. */
function depthsOf(
  ids: readonly string[],
  edges: readonly (readonly [string, string])[],
): Map<string, number> {
  const depth = new Map(ids.map((id) => [id, 0]))
  // relax as many times as there are nodes: a cycle stops at the bound, never loops
  for (let round = 0; round < Math.min(ids.length, DEEPEST); round++) {
    let moved = false
    for (const [from, to] of edges) {
      if (from === to) continue
      const next = Math.min(DEEPEST, (depth.get(from) ?? 0) + 1)
      if (next > (depth.get(to) ?? 0)) {
        depth.set(to, next)
        moved = true
      }
    }
    if (!moved) break
  }
  return depth
}
