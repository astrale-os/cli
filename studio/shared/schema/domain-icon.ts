/**
 * The icon a Domain's Schema declares (`defineSchema`'s `icon`, drawn per size), read from a
 * canonical Schema document: the same reading on the server, which sends it with a Domain's local
 * facts, and in the browser, which reads it from a bundle it already holds.
 */

import type { StudioSchemaBundle } from '../contracts/schema'

interface DeclaredSchema {
  origin?: unknown
  icon?: unknown
}

/** The markup of one size of an icon, as a canonical Schema carries it. */
function sizeOf(icon: unknown, size: 'small' | 'medium' | 'large'): string | undefined {
  const drawn = (icon as Record<string, { svg?: unknown } | undefined> | undefined)?.[size]
  return typeof drawn?.svg === 'string' && drawn.svg.length > 0 ? drawn.svg : undefined
}

/**
 * The icon the Domain at `origin` declares, as SVG markup, read from the bundle's canonical
 * Schema or the Schemas it depends on; the bundle's own Domain when no origin is given. The
 * small drawing, made to be read at the size of a line of text; a larger one where it is all a
 * Schema draws.
 */
export function domainIconOf(
  bundle: Pick<StudioSchemaBundle, 'ir' | 'schemaRoot' | 'schemaClosure'> | null | undefined,
  origin: string | undefined = bundle?.ir?.domain,
): string | undefined {
  if (!bundle || origin === undefined) return undefined
  const schemas = [bundle.schemaRoot, ...(bundle.schemaClosure ?? [])] as (
    | DeclaredSchema
    | undefined
  )[]
  const declared = schemas.find((schema) => schema?.origin === origin)
  return (
    sizeOf(declared?.icon, 'small') ??
    sizeOf(declared?.icon, 'medium') ??
    sizeOf(declared?.icon, 'large')
  )
}
