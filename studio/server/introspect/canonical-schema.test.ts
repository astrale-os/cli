import * as sdk from '@astrale-os/sdk/schema'
import {
  classIcon,
  core,
  defineSchema,
  edgeClass,
  func,
  method,
  nodeClass,
  output,
  property,
  valueSchema,
  view,
} from '@astrale-os/sdk/schema'
import { describe, expect, test } from 'bun:test'

import {
  extractCanonicalSchemaFromSdk,
  findCanonicalDomainSchemaExport,
  projectCore,
  isCanonicalDomainSchemaV1,
  type CanonicalDomainSchemaV1,
} from './canonical-schema'
import { decodeSchemaIR } from './schema-ir-json'

const string = valueSchema<string>()({ type: 'string' })
const boolean = valueSchema<boolean>()({ type: 'boolean' })
const rename = method({
  abstract: true,
  input: valueSchema<{ title: string }>()({
    type: 'object',
    properties: { title: { type: 'string' } },
    required: ['title'],
    additionalProperties: false,
  }),
  output: boolean,
  auth: 'authorized',
  policy: true,
})

const Named = nodeClass({
  icon: classIcon.neutral,
  inheritance: 'open',
  policies: { read: true },
  properties: { title: string },
})
const dependency = defineSchema('shared.example.dev', { name: 'Test Domain', classes: { Named } })
const documentIcon = classIcon.svg(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M4 2h12l4 4v16H4z"/></svg>',
)
const Document = nodeClass({
  description: 'A document.',
  icon: documentIcon,
  policies: { read: true },
  extends: [Named],
  properties: { slug: property(string, { description: 'Stable slug.' }) },
  methods: { rename },
})
const links = edgeClass.directed({
  // `target` holds Nodes of another Domain, so `source` is optional: it detaches when they go.
  source: { as: 'source', accepts: [Document], outgoing: '0..1' },
  target: { as: 'target', accepts: [Named], incoming: '0..*' },
  policies: { read: true },
})
const primary = core.node(Document, { slug: 'primary', title: 'Primary' })
const primaryLink = core.edge(primary, links, primary, {})
const schema = defineSchema('docs.example.dev', {
  name: 'Test Domain',
  dependencies: { shared: dependency },
  classes: { Document, links },
  functions: {
    search: func({ input: string, output: output.stream(string), auth: 'authenticated' }),
  },
  views: { documents: view({ description: 'Browse documents.' }) },
  core: { nodes: { primary }, edges: [primaryLink] },
})
const namedRef = { origin: dependency.origin, kind: 'class', name: 'Named' } as const
const documentRef = { origin: schema.origin, kind: 'class', name: 'Document' } as const

describe('canonical Schema projection', () => {
  test('recognizes exported V1 roots and preserves an invalid root as a preview', () => {
    expect(isCanonicalDomainSchemaV1(schema)).toBe(true)
    expect(findCanonicalDomainSchemaExport({ other: dependency, schema })).toBe(schema)

    const invalid = {
      format: 'astrale.dsl',
      version: 'v1',
      origin: 'not an origin',
      dependencies: {},
      classes: {},
      functions: {},
      policies: {},
      views: {},
      core: { nodes: {}, edges: [] },
    } as CanonicalDomainSchemaV1
    expect(extractCanonicalSchemaFromSdk(sdk, invalid)).toMatchObject({
      status: 'preview',
      revision: null,
      ir: { domain: 'not an origin' },
    })
  })

  test('uses the resolved Domain for Classes, dependency footprint, callables, and Views', () => {
    // a View's description and the Core are what the fixture's pages draw
    const extraction = extractCanonicalSchemaFromSdk(sdk, schema)
    expect(extraction.status).toBe('admitted')
    expect(extraction.revision).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(extraction.ir.classes.Document).toMatchObject({
      icon: documentIcon,
      extendsRefs: [namedRef],
      properties: { slug: { type: 'string' } },
      required: ['slug'],
      propertyMetadata: { slug: { required: true, description: 'Stable slug.' } },
      methods: {
        rename: {
          abstract: true,
          executable: true,
          input: { required: ['title'] },
          auth: 'authorized',
          output: { mode: 'value', schema: { type: 'boolean' } },
        },
      },
    })
    expect(extraction.ir.importsByKey['shared.example.dev:class.Named']).toEqual({
      origin: namedRef.origin,
      ref: namedRef,
      key: 'shared.example.dev:class.Named',
    })
    expect(
      extraction.ir.importedClassesByKey['shared.example.dev:class.Named']?.properties.title,
    ).toEqual({ type: 'string' })
    expect(extraction.ir.classes.links.endpoints).toMatchObject([
      { name: 'source', types: ['Document'], refs: [documentRef], cardinality: { min: 0, max: 1 } },
      { name: 'target', types: ['Named'], refs: [namedRef], cardinality: { min: 0, max: null } },
    ])
    expect(extraction.ir.functions.search).toMatchObject({
      auth: 'authenticated',
      output: { mode: 'stream' },
    })
    expect(extraction.ir.dependencies).toEqual([
      { origin: dependency.origin, revision: sdk.schema.revision(dependency) },
    ])
  })

  test('a core it cannot read in part keeps the rest', () => {
    const constant = {
      ref: { origin: 'docs.example.dev', kind: 'core' as const, name: 'primary' },
      class: documentRef,
      properties: { slug: 'primary' },
    }
    expect(
      projectCore({
        nodes: { primary: constant, broken: { ref: documentRef, class: documentRef } },
        edges: [
          { class: documentRef, source: { kind: 'domain' }, target: constant.ref },
          { class: documentRef, source: { kind: 'elsewhere' }, target: constant.ref },
        ],
      }),
    ).toEqual({
      nodes: { primary: constant },
      edges: [
        { class: documentRef, source: { kind: 'domain' }, target: constant.ref, properties: {} },
      ],
    })
    expect(projectCore(undefined)).toEqual({ nodes: {}, edges: [] })
  })

  test('a callable carries the triggers its contract declares, of the kinds Studio reads', () => {
    // a static Method's schedules, their input, zone, overlap and delay: the fixture's triggers
    // are drawn on its pages (triggers.spec.ts)
    const nightly = sdk.onSchedule({ name: 'nightly', cron: '0 3 * * *' })
    const sweep = func({
      input: valueSchema<object>()({ type: 'object', properties: {} }),
      output: boolean,
      auth: 'authorized',
      policy: false,
      execution: { durable: true },
      trigger: [nightly],
    })
    const jobs = defineSchema('jobs.example.dev', { name: 'Test Domain', functions: { sweep } })
    // a kind this Studio does not know yet, and a calendar it cannot read: left out
    const { ir } = extractCanonicalSchemaFromSdk(sdk, {
      ...jobs,
      functions: {
        sweep: {
          ...jobs.functions.sweep,
          trigger: [
            ...(jobs.functions.sweep.trigger ?? []),
            { kind: 'event', name: 'created' },
            { kind: 'schedule', name: 'broken', calendar: { hour: ['3'] }, timezone: 'UTC' },
          ],
        },
      },
    } as unknown as CanonicalDomainSchemaV1)
    expect(ir.functions.sweep?.durable).toBe(true)
    expect(ir.functions.sweep?.triggers).toEqual([
      { kind: 'schedule', name: 'nightly', calendar: { minute: [0], hour: [3] }, timezone: 'UTC' },
    ])
  })

  test('imports what the Schema reaches, with no compatibility API of the SDK', () => {
    const extraction = extractCanonicalSchemaFromSdk(
      { ...sdk, schema: { ...sdk.schema, compatibility: undefined } } as unknown as typeof sdk,
      schema,
    )
    expect(extraction.status).toBe('admitted')
    expect(Object.keys(extraction.ir.importsByKey)).toEqual(['shared.example.dev:class.Named'])
  })

  test('falls back to a preview when an older SDK cannot compare dependency meaning', () => {
    const older = {
      compareMeaning() {
        throw new Error('The Domain rejected compatibility admission.')
      },
    }
    const extraction = extractCanonicalSchemaFromSdk(
      { ...sdk, schema: { ...sdk.schema, compatibility: older } } as unknown as typeof sdk,
      schema,
    )
    expect(extraction).toMatchObject({ status: 'preview', revision: null })
    expect(extraction.ir.importsByKey).toEqual({})
  })

  test('every projection is read back by the decoder of persisted IR; a stale one is refused', () => {
    // The bundle cache and the review baseline persist this IR and decode it on the next
    // launch; one the decoder refuses is extracted again at every launch, silently.
    const persisted = (ir: unknown) => JSON.parse(JSON.stringify(ir))
    const admitted = extractCanonicalSchemaFromSdk(sdk, schema)
    const refusing = {
      ...sdk.bundle,
      accept() {
        throw new Error('The Domain refused its Bundle.')
      },
    }
    const preview = extractCanonicalSchemaFromSdk(
      { ...sdk, bundle: refusing } as unknown as typeof sdk,
      schema,
    )
    expect(preview.status).toBe('preview')
    for (const { ir } of [admitted, preview]) {
      expect(decodeSchemaIR(persisted(ir))).toEqual(ir)
    }
    // a projection from before callables carried their contracts, or without its format or Views
    const stale = persisted(admitted.ir)
    delete stale.classes.Document.methods.rename.input
    delete stale.classes.Document.methods.rename.output
    const unversioned = persisted(admitted.ir)
    delete unversioned.format
    const viewless = persisted(admitted.ir)
    delete viewless.views
    for (const refused of [stale, unversioned, viewless])
      expect(decodeSchemaIR(refused)).toBeUndefined()
  })
})
