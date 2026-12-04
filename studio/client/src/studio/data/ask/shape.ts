/**
 * What a Class is, as the bundle's Schemas say it: the Classes it descends from, and whether it is
 * one of another.
 */

import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { classRefKey, type IrClassRef, parseClassRefKey } from '@shared/schema/identity'

import { rulesOf } from '../../rules/model'
import { resolveClass } from '../../schema/inheritance'

const lineages = new WeakMap<StudioSchemaBundle, Map<string, readonly string[]>>()

/**
 * The Classes a Class declares it extends, by key: as the bundle's own Schema says, else as the
 * Schemas of its closure do, so a Class of another Domain a dataset holds is known by what it is
 * (a Shell `User` is a Kernel `Identity`) though the Domain's own Schema never names it.
 */
function parentsOf(bundle: StudioSchemaBundle, ref: IrClassRef): readonly string[] {
  let known = lineages.get(bundle)
  if (!known) lineages.set(bundle, (known = new Map()))
  const key = classRefKey(ref)
  let parents = known.get(key)
  if (parents === undefined) {
    const declared = resolveClass(bundle, ref)
    parents = declared
      ? (declared.extendsRefs ?? []).map(classRefKey)
      : ((
          rulesOf(bundle).catalogue?.words.schema.classes as
            | Record<string, { extends?: readonly string[] } | undefined>
            | undefined
        )?.[key]?.extends ?? [])
    known.set(key, parents)
  }
  return parents
}

/** Every Class `ref` descends from, by key, the nearest first; `ref` itself is not among them. */
export function ancestorsOf(bundle: StudioSchemaBundle, ref: IrClassRef): string[] {
  const own = classRefKey(ref)
  const seen = new Set<string>([own])
  const found: string[] = []
  let frontier = [...parentsOf(bundle, ref)]
  while (frontier.length > 0) {
    const next: string[] = []
    for (const key of frontier) {
      if (seen.has(key)) continue
      seen.add(key)
      found.push(key)
      const parent = parseClassRefKey(key)
      if (parent) next.push(...parentsOf(bundle, parent))
    }
    frontier = next
  }
  return found
}

/** Whether `ref` is `base` or descends from it, as the bundle's Schemas say. */
export function isA(bundle: StudioSchemaBundle, ref: IrClassRef, base: IrClassRef): boolean {
  const wanted = classRefKey(base)
  const seen = new Set<string>()
  const queue: string[] = [classRefKey(ref)]
  while (queue.length > 0) {
    const key = queue.shift()!
    if (key === wanted) return true
    if (seen.has(key)) continue
    seen.add(key)
    const parent = parseClassRefKey(key)
    if (parent) queue.push(...parentsOf(bundle, parent))
  }
  return false
}
