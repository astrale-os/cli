import type { JsonSchema, TypeDescriptor } from '@shared/contracts/schema'

import { isNodePathSchema } from '@shared/contracts/schema'
import { isFileSchema } from '@shared/schema/file-value'

/** JSON Schema → render-friendly descriptor (never reads zod). */
export function describe(s?: JsonSchema): TypeDescriptor {
  if (!s) return { kind: 'unknown', optional: false }
  const t = s.type
  const optional = Array.isArray(t) ? t.includes('null') : false
  const base = Array.isArray(t)
    ? (t.find((x) => x !== 'null') as string | undefined)
    : (t as string | undefined)
  if (s.enum) return { kind: 'enum', values: s.enum, optional }
  if (isNodePathSchema(s)) return { kind: 'ref', target: 'node', optional }
  if (base === 'array') return { kind: 'array', items: describe(s.items), optional }
  if (base === 'object') {
    const fields: Record<string, TypeDescriptor> = {}
    for (const [k, v] of Object.entries(s.properties ?? {})) fields[k] = describe(v as JsonSchema)
    return { kind: 'object', fields, required: s.required ?? [], optional }
  }
  if (
    base === 'string' ||
    base === 'number' ||
    base === 'integer' ||
    base === 'boolean' ||
    base === 'null'
  ) {
    return { kind: base, optional }
  }
  return { kind: 'unknown', optional }
}

/**
 * The named fields a value schema carries — an object's own properties, or those of the
 * objects a List holds — so a structured input or return reads as rows rather than as
 * one opaque "Object". A Node path is a reference and a file one value: neither is opened.
 */
export function fieldChildren(
  schema?: JsonSchema,
): { name: string; schema: JsonSchema; optional: boolean }[] {
  if (!schema) return []
  const kind = describe(schema).kind
  const holder = kind === 'object' ? schema : kind === 'array' ? schema.items : undefined
  if (!holder?.properties || isFileSchema(holder)) return []
  const required = new Set(holder.required ?? [])
  return Object.entries(holder.properties).map(([name, value]) => ({
    name,
    schema: value,
    optional: !required.has(name),
  }))
}
