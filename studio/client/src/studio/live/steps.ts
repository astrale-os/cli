/** The relationships a Node stands at, as Live follows them from it: its graph, and Access. */

import type { LiveStep } from '@shared/contracts/live'
import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { type IrClassRef, parseClassRefKey } from '@shared/schema/identity'

import { isA } from '../data/lineage'

/**
 * The relationships a Node of `classKey` can stand at, as the Schema declares them: each followed
 * one step from it, out of its source end, into its target end.
 */
export function stepsAround(bundle: StudioSchemaBundle, classKey: string): LiveStep[] {
  const ref = parseClassRefKey(classKey)
  if (!ref) return []
  const steps: LiveStep[] = []
  for (const member of Object.values(bundle.ir?.classes ?? {})) {
    if (member.type !== 'edge') continue
    member.endpoints?.slice(0, 2).forEach((end, index) => {
      const declared = (end.refs ?? []).filter((one): one is IrClassRef => one.kind === 'class')
      const accepted =
        declared.length > 0
          ? declared
          : end.types.map((name) => ({ origin: member.origin, kind: 'class' as const, name }))
      if (accepted.some((one) => isA(bundle, ref, one)))
        steps.push({
          via: `${member.origin}:class.${member.name}`,
          direction: index === 0 ? 'outgoing' : 'incoming',
        })
    })
  }
  return steps
}
