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
  path,
  policy,
  property,
  valueSchema,
  type Policy,
} from '@astrale-os/sdk/schema'
import { describe, expect, test } from 'bun:test'
import { z } from 'zod'

import { dependencyFootprints, type DependencyFootprintSchema } from './dependency-footprint'

const icon = classIcon.neutral
const string = valueSchema<string>()({ type: 'string' })
const boolean = valueSchema<boolean>()({ type: 'boolean' })

/** Base: what Mid builds on, and Top reaches only through Mid. */
const Tag = nodeClass({ icon, policies: { read: true }, properties: { label: string } })
const Unused = nodeClass({ icon, policies: { read: true }, properties: { never: string } })
const Named = nodeClass({
  icon,
  inheritance: 'open',
  policies: { read: true, update: ({ check, self }) => check(labelled, self) },
  properties: { title: string },
  methods: {
    rename: method({
      auth: 'authorized',
      policy: ({ check, self }) => check(labelled, self),
      input: z.object({ tag: path(Tag) }),
      output: boolean,
    }),
    find: method({
      static: true,
      auth: 'anonymous',
      input: z.object({ near: path(Tag) }),
      output: output.stream(string),
    }),
  },
})
const Labels = edgeClass.directed({
  policies: { read: true },
  source: { as: 'named', accepts: [Named], outgoing: '0..*' },
  target: { as: 'tag', accepts: [Tag], incoming: '0..*' },
})
// Annotated: the Policy and the Classes it names refer to each other.
const labelled: Policy<'object'> = policy({
  description: 'The caller labels the object.',
  match: ({ edge, subject, object }) =>
    edge({ source: object, class: () => Labels, target: subject }),
})
const Base = defineSchema('base.example.test', {
  name: 'Test Domain',
  classes: { Tag, Unused, Named, Labels },
  policies: { labelled },
})

/** Mid: imports Base; Top imports Mid only. */
const Folder = nodeClass({ icon, policies: { read: true }, properties: { path: string } })
const Spare = nodeClass({ icon, policies: { read: true } })
const Record = nodeClass({
  icon,
  inheritance: 'open',
  extends: [Named],
  policies: { read: true, update: ({ check, self }) => check(filing, self) },
  properties: { note: property(string, { required: false }) },
  methods: {
    archive: method({
      auth: 'authorized',
      input: z.object({ into: path(Folder) }),
      output: boolean,
      policy: ({ check, self }) => check(filing, self),
    }),
  },
})
const Filed = edgeClass.directed({
  policies: { read: true },
  source: { as: 'named', accepts: [Named], outgoing: '0..1' },
  target: { as: 'folder', accepts: [Folder], incoming: '0..*' },
})
const filing: Policy<'object'> = policy({
  description: 'The object is filed in a Folder the caller labels.',
  match: ({ edge, subject, object }) =>
    edge({ source: object, class: () => Filed, target: subject }),
})
const Mid = defineSchema('mid.example.test', {
  name: 'Test Domain',
  dependencies: { base: Base },
  classes: { Folder, Spare, Record, Filed },
  functions: {
    lookup: func({ auth: 'anonymous', input: z.object({ in: path(Folder) }), output: boolean }),
  },
  policies: { filing },
})

const Page = nodeClass({ icon, extends: [Record], policies: { read: true } })
const Shelf = nodeClass({
  icon,
  policies: { read: true },
  methods: {
    shelve: method({
      auth: 'authorized',
      input: z.object({ folder: path(Folder) }),
      output: boolean,
      policy: true,
    }),
  },
})
const Pinned = edgeClass.undirected({
  policies: { read: true },
  endpoints: [
    { as: 'page', accepts: [Page], incident: '0..*' },
    { as: 'folder', accepts: [Folder], incident: '0..*' },
  ],
})
const home = core.node(Page, { title: 'Home' })
const Top = defineSchema('top.example.test', {
  name: 'Test Domain',
  dependencies: { mid: Mid },
  classes: { Page, Shelf, Pinned },
  functions: {
    file: func({
      auth: 'authorized',
      input: z.object({ folder: path(Folder) }),
      output: boolean,
      policy: true,
    }),
  },
  core: { nodes: { home }, edges: [] },
})

function admitted(source: sdk.DomainSchema) {
  const { root, closure } = sdk.bundle.accept(sdk.bundle.create(source))
  return { domain: sdk.schema.resolve(root), closure }
}

describe('dependencyFootprints: what a Domain reaches of each dependency', () => {
  test('the walk returns what the deprecated compareMeaning returns, in its order', () => {
    for (const source of [Mid, Top]) {
      const { domain, closure } = admitted(source)
      const walked = dependencyFootprints(sdk.schema, domain, closure)
      for (const dependency of closure) {
        const legacy = sdk.schema.compatibility
          .compareMeaning({
            scope: { kind: 'dependency', dependent: domain.source },
            target: dependency,
          })
          .entries.map(({ subject }) => subject.key)
        expect(walked.get(dependency.origin)).toEqual(legacy)
      }
    }
  })

  test('inherited members are reached through a dependency the Domain does not import', () => {
    const { domain, closure } = admitted(Top)
    const base = dependencyFootprints(sdk.schema, domain, closure).get(Base.origin)

    expect(base).toEqual(
      expect.arrayContaining([
        'base.example.test:class.Named',
        'base.example.test:class.Named.property.title',
        'base.example.test:class.Named.method.rename',
        'base.example.test:class.Named.method.find',
        'base.example.test:class.Tag',
        'base.example.test:policy.labelled',
        'base.example.test:class.Labels',
      ]),
    )
    expect(base).not.toContain('base.example.test:class.Unused')
    expect(dependencyFootprints(sdk.schema, domain, closure).get(Mid.origin)).not.toContain(
      'mid.example.test:class.Spare',
    )
  })

  test('an SDK older than whole-state compatibility keeps its own answer', () => {
    const { domain, closure } = admitted(Top)
    const asked: string[] = []
    const older: DependencyFootprintSchema = {
      compatibility: {
        compareMeaning: ({ target }) => {
          asked.push(target.origin)
          return {
            entries: [
              { subject: { key: `${target.origin}:class.Kept` }, observations: [{ before: true }] },
              { subject: { key: `${target.origin}:class.Added` }, observations: [{}] },
            ],
          }
        },
      },
    }

    const footprints = dependencyFootprints(older, domain, closure)
    expect(asked).toEqual(closure.map(({ origin }) => origin))
    expect(footprints.get(Mid.origin)).toEqual(['mid.example.test:class.Kept'])
  })
})
