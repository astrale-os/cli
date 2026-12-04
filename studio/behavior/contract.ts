/**
 * Studio's Domain extension, `studio.astrale.ai/behavior`: what Studio reads from a Domain's code
 * beside its Schema, as the Behavior and Views tabs show it. A Domain's build produces it; Studio
 * reads it where the code is not at hand: on an instance the Domain is installed on, or in a
 * published version's deployment.
 *
 * Version 1 is the source overlay (each function's handler, what it reads, writes and calls, its
 * Integrations, and where the Schema's parts are declared), the Views with their pages and what
 * their code reaches, and the `/ui/…` routes the client registers. Every file is relative to the
 * Domain's root. A minor version only adds optional fields, which a 1.0 reader leaves out; a new
 * value of a closed set (an effect kind, a router) is a major version.
 */
import { z } from 'zod'

import type { SchemaOverlay, ViewInfo } from '../shared/contracts/schema'

export const STUDIO_BEHAVIOR_KEY = 'studio.astrale.ai/behavior'
/** The version this module produces. */
export const STUDIO_BEHAVIOR_VERSION = '1.0.0'
/** The versions this module reads. */
export const STUDIO_BEHAVIOR_ACCEPTS = '^1.0.0'

export interface StudioBehavior {
  overlay: SchemaOverlay
  views: ViewInfo[]
  /** each `/ui/…` route the client registers, to the component it renders */
  routes: Record<string, string>
}

const text = z.string()
const texts = z.array(text)
const line = z.number().int().nonnegative()

const SourceGap = z.object({ file: text, line, reason: text })
const SourceSite = z.object({ file: text, line })

const HandlerLink = z.object({
  owner: text,
  ownerKind: z.enum(['class', 'function']),
  kind: z.enum(['action', 'workflow']),
  method: text,
  static: z.boolean(),
  wiringFile: text.optional(),
  wiringLine: line.optional(),
  handlerFile: text.optional(),
  handlerLine: line.optional(),
  kernelCalls: texts.optional(),
  definitions: texts.optional(),
  calls: texts.optional(),
  integrations: texts.optional(),
  integrationGaps: z.array(SourceGap).optional(),
  implemented: z.boolean(),
  unlinked: z.boolean().optional(),
})

const SourceSpan = z.object({ file: text, startLine: line, endLine: line, doc: text.optional() })

const DefinitionEffect = z.object({
  kind: z.enum(['create', 'update', 'delete', 'transition', 'expect', 'read']),
  class: text,
  verb: text,
  file: text,
  line,
  property: text.optional(),
  from: text.optional(),
  event: text.optional(),
  to: text.optional(),
  role: z.enum(['root', 'traverse']).optional(),
})

const DefinitionPrecondition = z.object({
  kind: z.enum(['node', 'edge', 'none', 'exists', 'count', 'unchanged', 'query']),
  classes: texts,
  name: text.optional(),
  terms: z.array(
    z.object({
      term: z.enum([
        'node',
        'source',
        'target',
        'slug',
        'equals',
        'absent',
        'props',
        'range',
        'bounds',
        'ids',
        'query',
      ]),
      text,
    }),
  ),
  file: text,
  line,
  under: z
    .array(z.object({ kind: z.enum(['when', 'unless', 'each', 'caught']), source: text, line }))
    .optional(),
  gap: text.optional(),
})

const DefinitionInput = z.object({
  form: z.enum(['fields', 'value', 'none', 'unread']),
  fields: z.array(
    z.object({
      name: text,
      optional: z.boolean(),
      type: text,
      kind: z.enum(['node', 'nodes', 'value', 'values', 'unknown']),
      literals: z.array(z.union([z.string(), z.number(), z.boolean()])).optional(),
      doc: text.optional(),
      file: text,
      line,
      read: z.boolean().optional(),
      uses: z.array(
        z.object({
          kind: z.enum(['node', 'property']),
          class: text,
          property: text.optional(),
          verb: text,
          path: texts.optional(),
          file: text,
          line,
        }),
      ),
    }),
  ),
  gaps: z.array(SourceGap).optional(),
})

const DefinitionKind = z.enum(['query', 'mutation'])

const DefinitionLink = z.object({
  kind: DefinitionKind,
  id: text,
  name: text.optional(),
  file: text,
  line,
  classes: texts,
  doc: text.optional(),
  effects: z.array(DefinitionEffect).optional(),
  preconditions: z.array(DefinitionPrecondition).optional(),
  gaps: z.array(SourceGap).optional(),
  input: DefinitionInput.optional(),
})

const IntegrationLink = z.object({
  key: text,
  id: text.optional(),
  name: text.optional(),
  file: text.optional(),
  line: line.optional(),
  doc: text.optional(),
  operations: z
    .array(
      z.object({
        name: text,
        replay: z.array(z.enum(['safe', 'keyed', 'unsafe'])),
        line: line.optional(),
      }),
    )
    .optional(),
})

const ViewCall = z.object({ key: text, sites: z.array(SourceSite) })
const ViewDefinitionUse = z.object({ kind: DefinitionKind, id: text, sites: z.array(SourceSite) })
const ViewClassRead = z.object({ class: text, definitions: texts, sites: z.array(SourceSite) })

const ViewPage = z.object({
  id: text,
  path: text,
  name: text.optional(),
  params: texts,
  file: text,
  line,
  layout: z.literal(true).optional(),
  frames: texts.optional(),
  calls: z.array(ViewCall),
  definitions: z.array(ViewDefinitionUse),
  reads: z.array(ViewClassRead),
  links: z.array(z.object({ to: text, label: text.optional(), sites: z.array(SourceSite) })),
  unresolved: z.array(SourceGap),
})

const ViewReach = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('read'),
    scope: z.enum(['view', 'frontend']),
    sharedWith: texts,
    entries: texts,
    inferred: text.optional(),
    files: z.number().int().nonnegative(),
    calls: z.array(ViewCall),
    definitions: z.array(ViewDefinitionUse),
    reads: z.array(ViewClassRead),
    ownDefinitions: z.array(DefinitionLink),
    gaps: z.array(SourceGap),
    pages: z.object({
      router: z.enum(['tanstack-file', 'tanstack-code', 'react-router', 'none']),
      gaps: z.array(SourceGap),
      pages: z.array(ViewPage),
    }),
  }),
  z.object({ status: z.literal('none'), reason: text }),
  z.object({
    status: z.literal('unread'),
    reason: text,
    file: text.optional(),
    line: line.optional(),
  }),
])

const ViewInfo = z.object({
  slug: text,
  kind: z.enum(['inline-html', 'spa', 'unknown']),
  mount: text.optional(),
  url: text.optional(),
  file: text.optional(),
  description: text.optional(),
  reach: ViewReach.optional(),
})

const StudioBehaviorV1 = z.object({
  overlay: z.object({
    handlerLinks: z.array(HandlerLink),
    definitions: z.array(DefinitionLink),
    integrations: z.array(IntegrationLink),
    sourceSpans: z.record(text, SourceSpan),
  }),
  views: z.array(ViewInfo),
  routes: z.record(text, text),
})

/**
 * A payload of a version {@link STUDIO_BEHAVIOR_ACCEPTS} admits, whole or not at all: fields a
 * later minor version adds are left out.
 */
export function decodeStudioBehavior(payload: unknown): StudioBehavior | undefined {
  const decoded = StudioBehaviorV1.safeParse(payload)
  return decoded.success ? decoded.data : undefined
}

// The schema above is the contract's types, field for field.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
const _sameShape: Same<z.output<typeof StudioBehaviorV1>, StudioBehavior> = true
void _sameShape
