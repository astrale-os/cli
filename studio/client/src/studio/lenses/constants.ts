/**
 * A Domain's constants on its Structure: what it ships with its Schema, as data, beside its
 * Classes. One module, Constants, in the Domain's own area, holds them all; inside it, each Class
 * that has constants groups its own — folded until the reader opens it, its Class's name in the
 * plural (`Roles`, never the Class's own `Role`) and how many, and open, its constants a page at
 * a time. Each group is an instance of its Class: a dotted line
 * in inheritance's hue, named under the pointer, so it never reads as `is a`. The Edges the
 * Domain ships between constants of different Classes are drawn only while both groups are open.
 *
 * Only the open Domain's constants are drawn: in Live, those of the Schema the instance runs. A
 * constant is data, not structure: a solid pill of the core's hue (`datum`), and its group a
 * collection of them, so neither reads as a Class.
 */

import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { classRefKey } from '@shared/schema/identity'

import { CONSTANTS_MODULE } from '@/lib/targets'

import type { Scene, SceneCount, SceneGroup, SceneLink, SceneNode } from '../scene/types'

import { termsOf } from '../inspector/words'
import { domainName } from '../project/words'
import { catalogueOf } from '../rules/catalogue'
import { type Constant, constantsOf } from '../schema/constants'
import { resolveClass } from '../schema/inheritance'
import { areaId } from './structure'

/** The constants an open group reads at a time. */
export const CONSTANTS_PAGE = 8

/** The group of one Class's constants, by the Class's selection id. */
export const constantsGroupOf = (classTarget: string) => `${CONSTANTS_MODULE}/${classTarget}`

const counted = (value: number): SceneCount => ({
  label: value === 1 ? 'constant' : 'constants',
  value,
  glyph: 'constant',
  tone: 'core',
})

/**
 * The Structure `scene` of the Domain `bundle` holds, with the Domain's constants: the Scene
 * itself when it ships none.
 */
export function withConstants(scene: Scene, bundle: StudioSchemaBundle): Scene {
  const ir = bundle.ir
  const { constants, byId, links: shipped } = constantsOf(bundle)
  if (!ir || constants.length === 0) return scene
  const home = areaId(ir.domain)
  const area = scene.areas?.some((one) => one.id === home) ? { area: home } : {}
  const drawn = new Set(scene.nodes.map((node) => node.id))
  const read = catalogueOf(bundle)
  const terms = termsOf(read.status === 'read' ? read.catalogue : undefined)

  const byClass = new Map<string, Constant[]>()
  for (const constant of constants)
    byClass.set(constant.classTarget, [...(byClass.get(constant.classTarget) ?? []), constant])

  const groups: SceneGroup[] = [
    {
      id: CONSTANTS_MODULE,
      label: 'Constants',
      ...area,
      counts: [counted(constants.length)],
      grid: true,
    },
    ...[...byClass].map(([target, own]): SceneGroup => {
      const ref = own[0]!.classRef
      return {
        id: constantsGroupOf(target),
        label: terms.plural(classRefKey(ref), ref.name),
        ...(ref.origin === ir.domain ? {} : { caption: domainName(ref.origin) }),
        ...area,
        members: 'rows',
        within: CONSTANTS_MODULE,
        shut: true,
        counts: [counted(own.length)],
        pageSize: CONSTANTS_PAGE,
        datum: true,
      }
    }),
  ]

  // Each listed by its name, its Class read after it where the Index lists them together. A row
  // of its group, never a pill a focus lights through to the constants beyond.
  const nodes: SceneNode[] = constants.map((constant) => ({
    id: constant.id,
    kind: 'constant',
    shape: 'card',
    label: constant.label,
    sublabel: constant.classRef.name,
    icon: { glyph: 'constant', title: 'Constant' },
    tone: 'core',
    datum: true,
    group: constantsGroupOf(constant.classTarget),
    ...area,
  }))

  // A Class the canvas does not draw (its Domain hidden) is reached through its Domain's node.
  const classNode = (constant: Constant) =>
    [constant.classTarget, `domain.${constant.classRef.origin}`].find((id) => drawn.has(id))
  const instances: SceneLink[] = [...byClass].flatMap(([target, own]): SceneLink[] => {
    const to = classNode(own[0]!)
    if (!to) return []
    return [
      {
        id: `instance:${constantsGroupOf(target)}`,
        opens: target,
        kind: 'instance of',
        label: 'instance of',
        from: { nodes: own.map((constant) => constant.id) },
        to: { nodes: [to] },
        directed: true,
        tone: 'fn',
        nameOnFocus: true,
        ...area,
      },
    ]
  })
  const between: SceneLink[] = shipped.flatMap((link): SceneLink[] => {
    const from = link.from.kind === 'constant' ? byId.get(link.from.id) : undefined
    const to = link.to.kind === 'constant' ? byId.get(link.to.id) : undefined
    // between two of one Class, it would loop on their group: its constants' pages read it
    if (!from || !to || from.classTarget === to.classTarget) return []
    return [
      {
        id: link.id,
        opens: from.id,
        kind: 'constant link',
        label: link.name,
        from: { nodes: [from.id] },
        to: { nodes: [to.id] },
        directed: resolveClass(bundle, link.relation)?.orientation !== 'undirected',
        tone: 'edge',
        whenOpen: true,
        ...area,
      },
    ]
  })

  return {
    ...scene,
    key: `${scene.key}|constants`,
    nodes: [...scene.nodes, ...nodes],
    links: [...scene.links, ...instances, ...between],
    groups: [...scene.groups, ...groups],
  }
}

/**
 * The page of its group a constant is read on, while its group reads a page at a time: none for
 * a constant its group's first page holds, or that the Scene does not group.
 */
export function pageOfConstant(
  scene: Scene,
  id: string,
): { group: string; page: number } | undefined {
  const node = scene.nodes.find((candidate) => candidate.id === id)
  const group = node?.group
    ? scene.groups.find((candidate) => candidate.id === node.group)
    : undefined
  if (!group?.pageSize) return undefined
  const index = scene.nodes.filter((candidate) => candidate.group === group.id).indexOf(node!)
  return { group: group.id, page: Math.floor(index / group.pageSize) }
}
