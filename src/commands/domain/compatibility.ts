import type { GraphApi } from '@astrale-os/sdk/client'

import { Path } from '@astrale-os/sdk/graph/path'
import { K } from '@astrale-os/sdk/schema'

import { mapBounded } from '../../lib/concurrency'

/**
 * A Domain Node's `compatibility` (kernel#2265), passed through as the Kernel records it. Its one
 * member today is `kernel`; a Kernel Host before 1.0.0-beta.66 records none.
 */
export type DomainCompatibility = Readonly<Record<string, unknown>>

/** The Kernel's last conclusive judgment of a Domain's served sources. */
export interface KernelCompatibility {
  readonly status: 'compatible' | 'incompatible'
  /** The Kernel Runtime package version that judged them, not the Host release. */
  readonly version: string
  /** When the status began: it holds while the status does. */
  readonly since: string
  /** The rule an incompatible Domain breaks, and why; only for `incompatible`. */
  readonly rule?: string
  readonly reason?: string
}

const COMPATIBILITY = K.classes.Domain.properties.compatibility.key

/** Domain Nodes read at once; each is one point read on the instance Kernel. */
const NODE_READS = 6

/**
 * The `compatibility` the Domain Node of each origin records. An origin is absent when its Node
 * records none or the caller cannot read the Node, which a point read does not tell apart.
 */
export async function readCompatibility(
  graph: Pick<GraphApi, 'get'>,
  origins: readonly string[],
): Promise<ReadonlyMap<string, DomainCompatibility>> {
  const read = await mapBounded([...new Set(origins)], NODE_READS, async (origin) => {
    const node = await graph.get(Path.domain(origin as never))
    return [origin, node?.props[COMPATIBILITY]] as const
  })
  return new Map(
    read.flatMap(([origin, value]) => (record(value) ? [[origin, value] as const] : [])),
  )
}

/** The Kernel's judgment within a recorded `compatibility`, when it holds a well-formed one. */
export function kernelCompatibility(
  compatibility: DomainCompatibility | undefined,
): KernelCompatibility | undefined {
  const kernel = compatibility?.kernel
  if (
    !record(kernel) ||
    (kernel.status !== 'compatible' && kernel.status !== 'incompatible') ||
    typeof kernel.version !== 'string' ||
    typeof kernel.since !== 'string'
  ) {
    return undefined
  }
  return kernel as unknown as KernelCompatibility
}

/**
 * One line for a person: `compatible with Kernel <version> since <since>`, `incompatible with
 * Kernel <version> since <since>: <rule>: <reason>`, or `not recorded` when no judgment is.
 */
export function describeCompatibility(compatibility: DomainCompatibility | undefined): string {
  const kernel = kernelCompatibility(compatibility)
  if (kernel === undefined) return 'not recorded'
  const judged = `${kernel.status} with Kernel ${kernel.version} since ${kernel.since}`
  if (kernel.status === 'compatible') return judged
  return [judged, kernel.rule, kernel.reason].filter((part) => typeof part === 'string').join(': ')
}

function record(input: unknown): input is Readonly<Record<string, unknown>> {
  return input !== null && typeof input === 'object' && !Array.isArray(input)
}
