import type { GraphApi } from '@astrale-os/sdk/client'
import type { Node } from '@astrale-os/sdk/graph/node'

import { isInstanceUncertified, ResponseError } from '@astrale-os/sdk/client'
import { Path } from '@astrale-os/sdk/graph/path'
import { K } from '@astrale-os/sdk/schema'

import { readAllNodes } from '../../admin/graph'
import { reasonCode } from '../../connection/reasons'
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
const ORIGIN = K.classes.Domain.properties.origin.key

/** Requests in flight at once on the instance Kernel. */
const READS_AT_ONCE = 6
/** Origins read by one Query: the most values one `in` takes. */
const ORIGINS_PER_READ = 16

/**
 * The `compatibility` the Domain Node of each origin records. An origin is absent when its Node
 * records none or the caller cannot read the Node, which the read does not tell apart.
 */
export async function readCompatibility(
  graph: Pick<GraphApi, 'get' | 'query'>,
  origins: readonly string[],
): Promise<ReadonlyMap<string, DomainCompatibility>> {
  const wanted = [...new Set(origins)]
  const parts = Array.from({ length: Math.ceil(wanted.length / ORIGINS_PER_READ) }, (_, part) =>
    wanted.slice(part * ORIGINS_PER_READ, (part + 1) * ORIGINS_PER_READ),
  )
  const nodes = await mapBounded(parts, READS_AT_ONCE, (part) => readDomains(graph, part))
  return new Map(
    nodes.flat().flatMap(({ props }) => {
      const { [ORIGIN]: origin, [COMPATIBILITY]: value } = props
      return typeof origin === 'string' && record(value) ? [[origin, value] as const] : []
    }),
  )
}

/**
 * The Domain Nodes of up to `ORIGINS_PER_READ` origins, in one list. A Kernel serves no such list
 * while no certificate covers its data (a repair session, a break-glass release); it still serves
 * each Node alone.
 */
async function readDomains(
  graph: Pick<GraphApi, 'get' | 'query'>,
  origins: readonly string[],
): Promise<readonly Node[]> {
  try {
    return await readAllNodes(
      graph,
      {
        query: 'astrale.query/7',
        list: {
          nodes: [K.classes.Domain.key],
          where: { op: 'in', property: ORIGIN, values: origins },
          select: 'value',
        },
      },
      { label: 'Installed Domains', maximum: ORIGINS_PER_READ, maximumPages: ORIGINS_PER_READ },
    )
  } catch (error) {
    if (!isUncovered(error)) throw error
    const nodes = await mapBounded(origins, READS_AT_ONCE, (origin) =>
      graph.get(Path.domain(origin as never)),
    )
    return nodes.filter((node) => node !== null)
  }
}

function isUncovered(error: unknown): boolean {
  return (
    isInstanceUncertified(error) ||
    (error instanceof ResponseError && reasonCode(error.reason) === 'INSTANCE_MAINTENANCE')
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
