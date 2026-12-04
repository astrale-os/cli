/**
 * The Queries Live lists for a Domain on one instance. A Query runs as the Domain's code, and the
 * instance runs the code it was deployed with: Live lists the Queries the instance gives, with
 * the Schema extension, else the Project's, only while the instance runs the very Schema the
 * Project's code declares. Otherwise it lists none, and says why. The server holds the same line
 * when a Query is asked to run.
 */
import type { DefinitionLink, StudioSchemaBundle } from '@shared/contracts/schema'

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
