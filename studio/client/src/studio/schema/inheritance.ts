import type { IrClass, IrMethod, JsonSchema, StudioSchemaBundle } from '@shared/contracts/schema'
import type { IrClassRef } from '@shared/schema/identity'

import { KERNEL_ORIGIN } from '@shared/contracts/project'
import { classRefKey } from '@shared/schema/identity'

export { KERNEL_ORIGIN }

const KERNEL_IMPLEMENTATION_CLASSES = new Set([
  'Timestamped',
  'Descriptable',
  'Named',
  'Iconable',
  'Node',
  'Edge',
])

/** The Kernel bases everything is: a Node Class a `Node`, a relationship an `Edge`. They say nothing of a Class. */
const KERNEL_ROOT_CLASSES = new Set(['Node', 'Edge'])

/**
 * A Kernel base that only lends a Class a Property or two — a name, a description, timestamps, an
 * icon — and that nearly every Class carries: a trait, said in passing, never a parent worth a
 * place in a Class's lineage.
 */
export function isKernelTraitClass(reference: IrClassRef): boolean {
  return isKernelImplementationClass(reference) && !KERNEL_ROOT_CLASSES.has(reference.name)
}

interface InheritedGroup {
  ref: IrClassRef
  props: [name: string, schema: JsonSchema][]
  methods: { name: string; method: IrMethod }[]
}

export function resolveClass(
  bundle: StudioSchemaBundle,
  reference: string | IrClassRef,
): IrClass | undefined {
  const ir = bundle.ir
  if (!ir) return undefined
  if (typeof reference === 'string') return ir.classes[reference]
  return reference.origin === ir.domain
    ? ir.classes[reference.name]
    : ir.importedClassesByKey[classRefKey(reference)]
}

/** A Class and every Class it extends, however far up, by reference key. */
export function lineage(bundle: StudioSchemaBundle, ref: IrClassRef): Set<string> {
  const keys = new Set<string>()
  const queue = [ref]
  while (queue.length > 0) {
    const next = queue.shift()!
    const key = classRefKey(next)
    if (keys.has(key)) continue
    keys.add(key)
    queue.push(...(resolveClass(bundle, next)?.extendsRefs ?? []))
  }
  return keys
}

export function isKernelClass(reference: IrClassRef): boolean {
  return reference.origin === KERNEL_ORIGIN
}

/** Kernel implementation scaffolding that does not belong on Studio's domain canvas. */
export function isKernelImplementationClass(reference: IrClassRef): boolean {
  return isKernelClass(reference) && KERNEL_IMPLEMENTATION_CLASSES.has(reference.name)
}

/** A kernel base that says what a Class IS, rather than what it declares. */
export type KernelRole = 'identity' | 'function' | 'view'

const KERNEL_ROLES: Record<string, KernelRole> = {
  Identity: 'identity',
  Function: 'function',
  View: 'view',
}
/** stable painting order, so two Classes with the same roles read the same way */
const KERNEL_ROLE_ORDER: KernelRole[] = ['identity', 'function', 'view']

/** The role a single `extends` reference confers, if it is one of the kernel bases. */
function kernelRoleOf(reference: IrClassRef): KernelRole | undefined {
  return isKernelClass(reference) ? KERNEL_ROLES[reference.name] : undefined
}

/**
 * Every kernel role a Class carries, however far up the chain it was picked up.
 *
 * Being a principal or a callable is inherited whole: a Class three levels below
 * `Identity` is exactly as much an Identity as one that extends it outright, and the
 * canvas has to say so — the intermediate hops are nowhere in sight on the card.
 *
 * The walk resolves each parent through the bundle, so it crosses into imported domains
 * as far as their definitions were shipped; a parent that cannot be resolved simply ends
 * that branch. Cycles are guarded by `visited`, which a malformed schema can present.
 */
export function kernelRolesOfClass(
  bundle: StudioSchemaBundle,
  extendsRefs: readonly IrClassRef[],
): KernelRole[] {
  const found = new Set<KernelRole>()
  const visited = new Set<string>()
  const queue = [...extendsRefs]

  while (queue.length > 0) {
    const ref = queue.shift()!
    const key = classRefKey(ref)
    if (visited.has(key)) continue
    visited.add(key)
    const role = kernelRoleOf(ref)
    if (role) found.add(role)
    queue.push(...(resolveClass(bundle, ref)?.extendsRefs ?? []))
  }

  return KERNEL_ROLE_ORDER.filter((role) => found.has(role))
}

export function inheritedGroupsOfClass(
  bundle: StudioSchemaBundle,
  reference: string | IrClassRef,
): InheritedGroup[] {
  const selected = resolveClass(bundle, reference)
  if (!selected) return []
  const claimedProperties = new Set(Object.keys(selected.properties))
  const visited = new Set<string>([classRefKey(selected.ref)])
  const queue = [...(selected.extendsRefs ?? [])]
  const groups: InheritedGroup[] = []

  while (queue.length > 0) {
    const ref = queue.shift()!
    const key = classRefKey(ref)
    if (visited.has(key)) continue
    visited.add(key)
    const owner = resolveClass(bundle, ref)
    if (owner) queue.push(...(owner.extendsRefs ?? []))
    const props = Object.entries(owner?.properties ?? {}).filter(
      ([name]) => !claimedProperties.has(name),
    )
    const methods = Object.entries(owner?.methods ?? {})
      .filter(([, method]) => method.abstract)
      .map(([name, method]) => ({ name, method }))
    for (const [name] of props) claimedProperties.add(name)
    groups.push({ ref, props, methods })
  }

  return groups
}

/**
 * The whole chain a Class descends from, nearest first: level 0 holds the declared
 * parents, level 1 their parents, and so on. A base reached by several routes is listed
 * once, at the shallowest depth it is met. Kernel roots remain in the result because the
 * detail panel is the exhaustive account of the inheritance chain.
 */
export function ancestryOfClass(
  bundle: StudioSchemaBundle,
  extendsRefs: readonly IrClassRef[],
): IrClassRef[][] {
  const levels: IrClassRef[][] = []
  const visited = new Set<string>()
  let frontier = [...extendsRefs]
  while (frontier.length > 0) {
    const level: IrClassRef[] = []
    const next: IrClassRef[] = []
    for (const ref of frontier) {
      const key = classRefKey(ref)
      if (visited.has(key)) continue
      visited.add(key)
      level.push(ref)
      next.push(...(resolveClass(bundle, ref)?.extendsRefs ?? []))
    }
    if (level.length > 0) levels.push(level)
    frontier = next
  }
  return levels
}
