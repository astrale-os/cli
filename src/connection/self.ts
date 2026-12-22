import { NodeUnavailableError } from '@astrale-os/sdk/client'

import type { ConnectionContext } from './session'

import { AstraleError } from '../errors'
import { containsSelfRef, expandSelfReferences } from '../lib/self'

/** Metadata attached to errors after an authenticated caller-authored @self expansion. */
export interface SelfExpansionMeta {
  readonly original: string
  readonly expanded: string
  readonly selfId: string
  readonly slug?: string
}

/**
 * Run `action`; if it throws NodeUnavailableError, retain the authenticated
 * expansion for precise diagnostics. The error is re-thrown either way.
 */
export async function withSelfHint<T>(
  action: () => Promise<T>,
  meta: SelfExpansionMeta | undefined,
): Promise<T> {
  if (!meta) return action()
  try {
    return await action()
  } catch (err) {
    if (err instanceof NodeUnavailableError) {
      ;(err as Error & { expandedFromSelf?: SelfExpansionMeta }).expandedFromSelf = meta
    }
    throw err
  }
}

/** Expand @self in path-like commands and return metadata for NotFound diagnostics. */
export async function expandSelfInPath(
  path: string,
  context: ConnectionContext,
): Promise<{ readonly path: string; readonly meta?: SelfExpansionMeta }> {
  const expanded = await expandSelfValues(path, [], context)
  return expanded.meta === undefined
    ? { path: expanded.path }
    : { path: expanded.path, meta: expanded.meta }
}

/**
 * Expand @self in the places of a Query v7 document that name a Node: a `path`, an `id`, and the
 * `ids` and `paths` of a condition. The Kernel does not know the alias and would answer an empty
 * list. A value a condition compares with stays as written.
 */
export async function expandSelfInDocument<Document>(
  document: Document,
  context: ConnectionContext,
): Promise<Document> {
  const references: string[] = []
  visitReferences(document, (reference) => {
    references.push(reference)
    return reference
  })
  const expanded = await expandSelfValues('', references, context)
  if (expanded.meta === undefined) return document
  let index = 0
  return visitReferences(document, (_, bare) => {
    const reference = expanded.parameters[index++]!
    return bare ? reference.replace(/^@/, '') : reference
  }) as Document
}

/** The document with each text that names a Node replaced; `bare` where a NodeId stands alone. */
function visitReferences(
  value: unknown,
  replace: (reference: string, bare: boolean) => string,
): unknown {
  const named = (entry: unknown, bare: boolean): unknown => {
    if (Array.isArray(entry)) return entry.map((item) => named(item, bare))
    return typeof entry === 'string' ? replace(entry, bare) : visitReferences(entry, replace)
  }
  if (Array.isArray(value)) return value.map((entry) => visitReferences(entry, replace))
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => {
      if (key === 'path' || key === 'paths') return [key, named(entry, false)]
      if (key === 'id' || key === 'ids') return [key, named(entry, true)]
      const compared = key === 'value' || key === 'values' || key === 'literal'
      return [key, compared ? entry : visitReferences(entry, replace)]
    }),
  )
}

/** Expand @self once across one Call path and its CLI-authored string parameters. */
export async function expandSelfInCall(
  path: string,
  parameters: Readonly<Record<string, unknown>>,
  context: ConnectionContext,
): Promise<{
  readonly path: string
  readonly parameters: Readonly<Record<string, unknown>>
  readonly meta?: SelfExpansionMeta
}> {
  const values = Object.values(parameters).filter(
    (value): value is string => typeof value === 'string',
  )
  const expanded = await expandSelfValues(path, values, context)
  if (expanded.parameters === values) {
    return expanded.meta === undefined
      ? { path: expanded.path, parameters }
      : { path: expanded.path, parameters, meta: expanded.meta }
  }
  let index = 0
  const entries = Object.entries(parameters).map(([key, value]) => [
    key,
    typeof value === 'string' ? expanded.parameters[index++] : value,
  ])
  const resolved = Object.freeze(Object.fromEntries(entries))
  return expanded.meta === undefined
    ? { path: expanded.path, parameters: resolved }
    : { path: expanded.path, parameters: resolved, meta: expanded.meta }
}

async function expandSelfValues(
  path: string,
  parameters: readonly string[],
  context: ConnectionContext,
): Promise<{
  readonly path: string
  readonly parameters: readonly string[]
  readonly meta?: SelfExpansionMeta
}> {
  if (!containsSelfRef(path) && !parameters.some(containsSelfRef)) {
    return { path, parameters }
  }
  // @self is the selected caller (`self`), never the Domain used for graph access.
  const { id } = await context.self()
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new AstraleError(
      'SELF_RESOLUTION_FAILED',
      '`@self` could not be resolved: authenticated Identity.whoami returned no NodeId.',
    )
  }
  const expandedPath = expandSelfReferences(path, id)
  const expandedParameters = parameters.map((parameter) => expandSelfReferences(parameter, id))
  const changed =
    expandedPath !== path ||
    expandedParameters.some((parameter, index) => parameter !== parameters[index])
  if (!changed) return { path, parameters }
  return {
    path: expandedPath,
    parameters: expandedParameters,
    meta: {
      original: path,
      expanded: expandedPath,
      selfId: id,
      ...(context.target.slug === undefined ? {} : { slug: context.target.slug }),
    },
  }
}
