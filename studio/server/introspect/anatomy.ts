/**
 * anatomy.ts — what a Domain's code holds beside its Schema: the origin it declares, the Views it
 * serves and the `/ui/…` routes its client registers. Every source is parsed statically, never
 * executed (its dependency graph may have import side effects).
 */
import { join } from 'node:path'

import type { DomainAnatomy, SchemaIR, StudioSchemaBundle } from '../../shared/contracts/schema'
import type { DomainHandle } from '../domain/registry'
import type { ReachContext } from './anatomy/views/reach'

import { resolveDomainEntry } from '../domain/registry'
import { clientRoutes } from './anatomy/client-routes'
import { findSchemaDefinition, schemaProject } from './anatomy/schema-definition'
import { readTextSafe } from './anatomy/source'
import { buildViews } from './anatomy/views'
import { dependencyOrigins } from './canonical-schema'

interface AnatomyArgs {
  root: string
  schemaDirName: string
  clientDir?: string
  canonicalViews?: NonNullable<SchemaIR['views']>
  /** what the reading of each View's code knows of the Domain; without it, Views carry no reach */
  reach?: Omit<ReachContext, 'root' | 'schemaDirName'>
}

export function buildAnatomy({
  root,
  schemaDirName,
  clientDir,
  canonicalViews,
  reach,
}: AnatomyArgs): DomainAnatomy {
  // Parse the authored schema modules once for both the origin and View lookups.
  const schemaSources = schemaProject(root, schemaDirName)
  const schema = findSchemaDefinition(root, schemaDirName, schemaSources)
  return {
    origin: schema?.origin ?? textualOrigin(root, schemaDirName),
    views: buildViews(root, schemaDirName, canonicalViews, schemaSources, reach),
    routes: clientRoutes(root, clientDir ?? null),
  }
}

/**
 * A Domain's anatomy as its bundle lets the reading of its Views' code know the Domain: a View's
 * reach is read only against an admitted DSL Schema and the definitions its overlay holds.
 */
export function anatomyOf(
  handle: Pick<DomainHandle, 'root' | 'schemaDirName'>,
  bundle: Pick<StudioSchemaBundle, 'ir' | 'schemaRoot' | 'overlay'> | null,
  clientDir: string | undefined,
): DomainAnatomy {
  const canonicalViews = bundle?.ir?.format === 'astrale.dsl' ? (bundle.ir.views ?? {}) : undefined
  return buildAnatomy({
    root: handle.root,
    schemaDirName: handle.schemaDirName,
    clientDir,
    canonicalViews,
    ...(bundle && canonicalViews
      ? {
          reach: {
            ir: bundle.ir,
            definitions: bundle.overlay.definitions,
            dependencies: dependencyOrigins(bundle.schemaRoot),
          },
        }
      : {}),
  })
}

/** Textual fallback for the Schema origin when no `defineSchema` call resolves statically. */
const DEFINE_SCHEMA_ORIGIN = /defineSchema\(\s*['"]([^'"]+)['"]/

/** The origin a `defineSchema` call names in the Domain's entry, else in the Schema's index. */
function textualOrigin(root: string, schemaDirName: string): string {
  const domainFile = resolveDomainEntry(root)
  return (
    (domainFile === null ? '' : readTextSafe(domainFile)).match(DEFINE_SCHEMA_ORIGIN)?.[1] ??
    readTextSafe(join(root, schemaDirName, 'index.ts')).match(DEFINE_SCHEMA_ORIGIN)?.[1] ??
    ''
  )
}
