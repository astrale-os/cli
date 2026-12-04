/**
 * The Queries Live lists for a Domain on one instance. A Query runs as the Domain's code, and the
 * instance runs the code it was deployed with: Live lists the Queries the instance gives, with
 * the Schema extension, else the Project's, only while the instance runs the very Schema the
 * Project's code declares. Otherwise it lists none, and says why. The server holds the same line
 * when a Query is asked to run. Each is listed by its title, under the Class it starts from.
 */
import type { DefinitionLink, IrClass, StudioSchemaBundle } from '@shared/contracts/schema'
import type { IrClassRef } from '@shared/schema/identity'

import { effectClass } from '../schema/definitions'
import { resolveClass } from '../schema/inheritance'

export type LiveQueries =
  | { readonly queries: readonly DefinitionLink[] }
  /** none listed: the hint says why, on hover */
  | { readonly queries: readonly []; readonly hint: string }

const queriesIn = (bundle: StudioSchemaBundle) =>
  bundle.overlay.definitions.filter((definition) => definition.kind === 'query')

/** The Queries of `live` (the installed Domain), the Project's `draft` when it is the same. */
export function liveQueriesOf(
  live: StudioSchemaBundle,
  draft: StudioSchemaBundle | undefined,
): LiveQueries {
  const installed = live.installed
  if (installed === undefined || installed.extension === 'read') return { queries: queriesIn(live) }
  if (installed.revision === undefined)
    return { queries: [], hint: live.error?.message ?? 'The instance names no version.' }
  if (draft === undefined) return { queries: [], hint: 'Reading this Project’s code.' }
  if (draft.schemaRevision === undefined)
    return { queries: [], hint: 'This Project’s code has no Schema to compare.' }
  if (draft.schemaRevision !== installed.revision)
    return { queries: [], hint: `${installed.instance} runs another version of this Domain.` }
  return { queries: queriesIn(draft) }
}

/** A definition's name as a title: `issueInProject` reads "Issue in project". */
export function titleOf(definition: Pick<DefinitionLink, 'id' | 'name'>): string {
  const name = definition.name ?? definition.id.split('.').pop() ?? definition.id
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_.]+/g, ' ')
    .toLowerCase()
    .trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The Classes an end accepts: its exact coordinates, or its local names where the Schema gives only those. */
function endRefs(member: IrClass, index: 0 | 1): IrClassRef[] {
  const end = member.endpoints?.[index]
  if (!end) return []
  if (end.refs?.length) return end.refs.filter((ref): ref is IrClassRef => ref.kind === 'class')
  return end.types.map((name) => ({ origin: member.origin, kind: 'class' as const, name }))
}

/** The Classes a Query starts from: each root read, a relationship read from its first end. */
export function rootsOf(bundle: StudioSchemaBundle, definition: DefinitionLink): IrClassRef[] {
  const domain = bundle.ir?.domain ?? ''
  const roots: IrClassRef[] = []
  for (const effect of definition.effects ?? []) {
    if (effect.kind !== 'read' || effect.role !== 'root') continue
    const ref = effectClass(domain, effect.class)
    const member = resolveClass(bundle, ref)
    if (!member) continue
    const start = member.type === 'edge' ? endRefs(member, 0)[0] : ref
    if (start) roots.push(start)
  }
  return roots
}
