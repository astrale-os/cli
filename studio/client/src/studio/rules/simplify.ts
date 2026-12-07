import type { Catalogue, Meaning } from '@astrale-os/visual'

/**
 * A rule's Meaning without the clauses that say nothing. A Policy that takes a Role as its input
 * checks the input's Class; given a Core Node of a Class it already names (`ref(roles.reader)`),
 * that check always holds, and the reader would still say it: “… and the role “reader” is a role
 * (Kernel) or a role (Shop)”. In a conjunction such a check is dropped, and a conjunction left with
 * one operand is that operand. Elsewhere (under `or`, alone) it is kept: dropping it there would
 * change what the rule says.
 */

type Schema = Catalogue['words']['schema']

interface Node {
  readonly kind?: unknown
  readonly [key: string]: unknown
}

const isNode = (value: unknown): value is Node =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** Whether `name` is `ancestor` or extends it, through the Schema's Classes. */
export function extendsClass(schema: Schema, name: string, ancestor: string): boolean {
  const seen = new Set<string>()
  const queue = [name]
  while (queue.length > 0) {
    const each = queue.shift()!
    if (each === ancestor) return true
    if (seen.has(each)) continue
    seen.add(each)
    queue.push(...(schema.classes[each]?.extends ?? []))
  }
  return false
}

/** A type check of a Core Node that the Schema already gives one of the Classes it checks. */
function holdsAlways(node: Node, schema: Schema): boolean {
  if (node.kind !== 'typed' || !isNode(node.term) || node.term.kind !== 'individual') return false
  const own = node.term.classes
  const checked = node.classes
  if (!Array.isArray(own) || !Array.isArray(checked) || own.length === 0) return false
  return own.some((cls) =>
    checked.some(
      (each) =>
        typeof cls === 'string' && typeof each === 'string' && extendsClass(schema, cls, each),
    ),
  )
}

function simplified(value: unknown, schema: Schema): unknown {
  if (Array.isArray(value)) return value.map((each) => simplified(each, schema))
  if (!isNode(value)) return value
  const out: Record<string, unknown> = {}
  for (const [key, each] of Object.entries(value)) out[key] = simplified(each, schema)
  if (out.kind !== 'and' || !Array.isArray(out.operands)) return out
  const kept = (out.operands as unknown[]).filter(
    (each) => !isNode(each) || !holdsAlways(each, schema),
  )
  if (kept.length === out.operands.length || kept.length === 0) return out
  return kept.length === 1 ? kept[0] : { ...out, operands: kept }
}

/** The Meaning without its clauses that always hold (see the module's note). */
export function withoutTautologies(meaning: Meaning, schema: Schema): Meaning {
  return { ...meaning, frame: simplified(meaning.frame, schema) } as Meaning
}
