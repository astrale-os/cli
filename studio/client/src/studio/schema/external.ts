import type { SchemaIR, StudioSchemaBundle } from '@shared/contracts/schema'
import type { IrClassRef } from '@shared/schema/identity'

import { classRefKey, isIrClassRef } from '@shared/schema/identity'

import { KERNEL_ORIGIN } from './inheritance'

interface ExternalMember {
  name: string
  ref: IrClassRef
  /** A relationship reaches it — as opposed to being imported and used somewhere else. */
  connected?: boolean
}

export interface ExternalDomain {
  origin: string
  kind: 'kernel' | 'external'
  members: ExternalMember[]
}

/** The imported Classes a relationship of this domain joins to one of its own node Classes. */
function connectedMembers(ir: SchemaIR): ExternalMember[] {
  const result: ExternalMember[] = []
  for (const edge of Object.values(ir.classes)) {
    if (edge.type !== 'edge' || !edge.endpoints) continue
    const [source, target] = edge.endpoints
    if (!source || !target) continue
    for (const [localEndpoint, externalEndpoint] of [
      [source, target],
      [target, source],
    ] as const) {
      const local = localEndpoint.refs
        .filter(isIrClassRef)
        .some((ref) => ref.origin === ir.domain && ir.classes[ref.name]?.type === 'node')
      if (!local) continue
      for (const ref of externalEndpoint.refs.filter(isIrClassRef)) {
        if (ref.origin === ir.domain) continue
        const descriptor = ir.importsByKey[classRefKey(ref)]
        if (descriptor !== undefined)
          result.push({ name: ref.name, ref: descriptor.ref, connected: true })
      }
    }
  }
  return result
}

/**
 * Every domain this one depends on, and what of it it depends on.
 *
 * Not just the far ends of relationships: `importsByKey` is the footprint the DSL resolved
 * as reachable — Classes named in properties, in policies, in Views, in Core — so a domain
 * imported without a single edge to it is a dependency all the same. The ones a
 * relationship reaches are marked, because those are the ones the canvas draws a line to.
 */
export function externalDomains(bundle: StudioSchemaBundle): ExternalDomain[] {
  const ir = bundle.ir
  if (!ir) return []
  const byOrigin = new Map<string, Map<string, ExternalMember>>()
  const remember = (origin: string, member: ExternalMember) => {
    const members = byOrigin.get(origin) ?? new Map<string, ExternalMember>()
    const key = classRefKey(member.ref)
    members.set(key, { ...member, connected: members.get(key)?.connected || member.connected })
    byOrigin.set(origin, members)
  }

  for (const member of connectedMembers(ir)) remember(member.ref.origin, member)
  for (const descriptor of Object.values(ir.importsByKey)) {
    const { origin, name } = descriptor.ref
    if (origin === ir.domain) continue
    // An imported EDGE is a relationship, not a member to list: it shows as the line
    // between the two Classes it joins.
    if (ir.importedClassesByKey[descriptor.key]?.type === 'edge') continue
    remember(origin, { name, ref: descriptor.ref })
  }

  return [...byOrigin]
    .map(([origin, members]) => ({
      origin,
      kind: origin === KERNEL_ORIGIN ? ('kernel' as const) : ('external' as const),
      // What the canvas connects first: the same reading the external frames use.
      members: [...members.values()].sort((left, right) =>
        !left.connected === !right.connected
          ? left.name.localeCompare(right.name)
          : left.connected
            ? -1
            : 1,
      ),
    }))
    .sort((left, right) =>
      left.kind === right.kind
        ? left.origin.localeCompare(right.origin)
        : left.kind === 'kernel'
          ? 1
          : -1,
    )
}
