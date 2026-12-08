import type { SourceSpan } from '@shared/contracts/schema'

import * as sdk from '@astrale-os/sdk/schema'
import { describe, expect, test } from 'bun:test'

import {
  type CanonicalDomainSchemaV1,
  extractCanonicalSchemaFromSdk,
  type SchemaSdk,
} from '../../../../server/introspect/canonical-schema'
import { bundle } from '../schema/__tests__/fixture'
import { projectRules, writtenSites } from './rules'
import { standIns } from './thread'

/**
 * Notes, admitted by the installed SDK as the server admits an authored Schema: every Class is
 * read by everyone (`true`, the Kernel's default, which the Schema stores nothing for), a Note is
 * traversed alike and updated by its author (a Policy); an Archive reads and traverses `false`
 * and creates `true`, which the Schema stores.
 */
function notes(origin: string, archive: boolean) {
  const { classIcon, defineSchema, edgeClass, K, KernelSchema, nodeClass, policy } = sdk
  const isAuthor = policy({
    match: ({ edge, subject, object }) =>
      edge({ source: object, class: () => WrittenBy, target: subject }),
  })
  const Author = nodeClass({
    icon: classIcon.neutral,
    extends: [K.classes.Identity],
    policies: { read: true },
    properties: {},
  })
  const Note = nodeClass({
    icon: classIcon.neutral,
    policies: { read: true, traverse: true, update: () => isAuthor },
    properties: {},
  })
  const WrittenBy = edgeClass.directed({
    policies: { read: true },
    source: { as: 'note', accepts: [Note], outgoing: '1' },
    target: { as: 'author', accepts: [Author], incoming: '0..*' },
  })
  const Archive = nodeClass({
    icon: classIcon.neutral,
    policies: { read: false, traverse: false, create: true },
    properties: {},
  })
  return defineSchema(origin, {
    name: 'Notes',
    dependencies: { kernel: KernelSchema },
    classes: archive ? { Author, Note, WrittenBy, Archive } : { Author, Note, WrittenBy },
    policies: { isAuthor },
  })
}

/** Notes whose only rules are written `true`: a Class the Kernel's default already admits. */
function plain(origin: string) {
  const { classIcon, defineSchema, KernelSchema, nodeClass } = sdk
  const Note = nodeClass({
    icon: classIcon.neutral,
    policies: { read: true, traverse: true },
    properties: {},
  })
  return defineSchema(origin, {
    name: 'Notes',
    dependencies: { kernel: KernelSchema },
    classes: { Note },
  })
}

const span = (line: number): SourceSpan => ({
  file: 'schema/index.ts',
  startLine: line,
  endLine: line,
})

/** A Schema the installed SDK admits, its code writing a rule at each of `written`, as Build reads it. */
function admitted(schema: unknown, written: readonly string[]) {
  const result = extractCanonicalSchemaFromSdk(
    sdk as unknown as SchemaSdk,
    schema as CanonicalDomainSchemaV1,
  )
  expect(result.status).toBe('admitted')
  return bundle(
    {},
    {
      domainId: 'notes',
      ir: result.ir,
      schemaRoot: result.root,
      schemaClosure: [...(result.closure ?? [])],
      overlay: {
        handlerLinks: [],
        definitions: [],
        integrations: [],
        sourceSpans: Object.fromEntries(written.map((site, index) => [site, span(index + 1)])),
      },
    },
  )
}

const NOTE_WRITES = [
  'class.Author#read',
  'class.Note#read',
  'class.Note#traverse',
  'class.Note#update',
  'class.WrittenBy#read',
]

describe('the Index lists the constants rules are written as', () => {
  test('a Class whose rules are only `true` lists `true`, not that nothing is written', () => {
    const index = projectRules(
      admitted(plain('plain.example.dev'), ['class.Note#read', 'class.Note#traverse']),
      {},
    ).index!
    expect(index.empty).toBeUndefined()
    expect(index.groups.find((group) => group.id === 'rules.written')).toEqual({
      id: 'rules.written',
      label: 'Booleans',
      phrase: true,
    })
    expect(index.entries).toEqual([
      {
        id: 'written.true',
        label: 'true',
        title: 'Written true',
        detail: '2 places',
        group: 'rules.written',
        tone: 'who',
        icon: { glyph: 'true' },
        ops: ['read', 'traverse'],
      },
    ])
  })

  test('nothing is written only where neither a Policy, a constant nor a constraint is', () => {
    // read in Live or from a Publication, no code says `true` is written: the Schema stores none
    const index = projectRules(admitted(plain('plain.example.dev'), []), {}).index!
    expect(index.entries).toEqual([])
    expect(index.groups.map((group) => group.id)).toEqual(['rules.what'])
    expect(index.empty).toBe('No rule is written: the Kernel’s defaults apply.')
  })

  test('`true` and `false` after the Policies, before the constraints, each by the operations it decides', () => {
    const index = projectRules(
      admitted(notes('notes.example.dev', true), [
        ...NOTE_WRITES,
        'class.Archive#read',
        'class.Archive#traverse',
        'class.Archive#create',
      ]),
      {},
    ).index!
    expect(index.groups.map((group) => group.id)).toEqual([
      'rules.who',
      'rules.written',
      'rules.what',
    ])
    expect(
      index.entries.map((entry) => [entry.group, entry.label, entry.detail, entry.ops]),
    ).toEqual([
      ['rules.who', 'is Author', '1 place', ['update']],
      ['rules.written', 'true', '5 places', ['read', 'traverse', 'create']],
      ['rules.written', 'false', '2 places', ['read', 'traverse']],
      ['rules.what', 'exactly one', '1 place', undefined],
    ])
  })

  test('a constant the Schema stores is listed though no code is read', () => {
    const index = projectRules(admitted(notes('notes.example.dev', true), []), {}).index!
    expect(
      index.entries
        .filter((entry) => entry.group === 'rules.written')
        .map((entry) => [entry.label, entry.ops]),
    ).toEqual([
      ['true', ['create']],
      ['false', ['read', 'traverse']],
    ])
  })
})

describe('a constant selected', () => {
  const notesBundle = admitted(notes('notes.example.dev', true), [
    ...NOTE_WRITES,
    'class.Archive#read',
    'class.Archive#traverse',
    'class.Archive#create',
  ])

  test('stands for each place it is written, a Policy’s place apart', () => {
    expect(writtenSites(notesBundle, 'written.true').map((site) => site.id)).toEqual([
      'class.Author#read',
      'class.Note#read',
      'class.WrittenBy#read',
      'class.Note#traverse',
      'class.Archive#create',
    ])
    expect(writtenSites(notesBundle, 'written.false').map((site) => site.id)).toEqual([
      'class.Archive#read',
      'class.Archive#traverse',
    ])
  })

  test('lights the rows of its places on the Rules map, and their Classes elsewhere', () => {
    const rules = projectRules(notesBundle, {})
    expect(standIns(notesBundle, rules, 'written.true')).toEqual([
      'class.Archive#create',
      'class.Author#read',
      'class.Note#read',
      'class.Note#traverse',
      'class.WrittenBy#read',
    ])
    // a map that draws no rule: its cards and links alone
    const structure = {
      ...rules,
      nodes: rules.nodes.map(({ rules: _, ...node }) => node),
      links: rules.links.map(({ rules: _, ...link }) => link),
    }
    expect(standIns(notesBundle, structure, 'written.false')).toEqual(['class.Archive'])
  })
})
