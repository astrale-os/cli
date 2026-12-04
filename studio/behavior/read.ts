/**
 * Studio's Domain extension read from a Domain's code: the reading Build mode makes of the
 * Domain's sources, against the Schema the Domain builds.
 */

import type { DomainHandle } from '../server/domain/registry'
import type { SchemaIR } from '../shared/contracts/schema'
import type { StudioBehavior } from './contract'

import { anatomyOf } from '../server/introspect/anatomy'
import { resolveClientPackage } from '../server/introspect/client-package'
import { overlayOf } from '../server/introspect/overlay'

/**
 * The `studio.astrale.ai/behavior` payload of the Domain `handle` lays out, read against its
 * Schema: `ir`, as Studio projects it, and the canonical `root` it projects.
 */
export async function readStudioBehavior(
  handle: Pick<DomainHandle, 'root' | 'schemaDir' | 'schemaDirName'>,
  schema: { ir: SchemaIR; root: unknown },
): Promise<StudioBehavior> {
  const overlay = overlayOf(handle, schema.ir, schema.root)
  const client = await resolveClientPackage(handle.root)
  const { views, routes } = anatomyOf(
    handle,
    { ir: schema.ir, schemaRoot: schema.root, overlay },
    client.status === 'available' ? client.sourceDir : undefined,
  )
  return { overlay, views, routes }
}
