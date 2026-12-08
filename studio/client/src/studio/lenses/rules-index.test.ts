import type { SourceSpan } from '@shared/contracts/schema'

import * as sdk from '@astrale-os/sdk/schema'
import { describe, expect, test } from 'bun:test'

import {
  type CanonicalDomainSchemaV1,
  extractCanonicalSchemaFromSdk,
  type SchemaSdk,
} from '../../../../server/introspect/canonical-schema'
import { bundle } from '../schema/__tests__/fixture'
import { scopeChecks, scopeOf } from '../schema/requirements'
import { projectRules } from './rules'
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

const globals = (index: NonNullable<ReturnType<typeof projectRules>['index']>) =>
  index.entries
    .filter((entry) => entry.group === 'rules.globals')
    .map((entry) => [entry.id, entry.label, entry.icon?.glyph, entry.tone])

describe('the Index lists the Globals: each place a rule is written as a constant', () => {
  test('a Class whose rules are only `true` lists them; nothing is written only where no code writes one', () => {
    const plainNotes = (written: string[]) =>
      projectRules(admitted(plain('plain.example.dev'), written), {}).index!
    const index = plainNotes(['class.Note#read', 'class.Note#traverse'])
    expect(index.empty).toBeUndefined()
    expect(globals(index)).toEqual([
      ['class.Note#read', 'Note.read', 'allow', 'success'],
      ['class.Note#traverse', 'Note.traverse', 'allow', 'success'],
    ])
    // read in Live or from a Publication, no code says `true` is written: the Schema stores none
    const unread = plainNotes([])
    expect(unread.entries).toEqual([])
    expect(unread.empty).toBe('No rule is written: the Kernel’s defaults apply.')
  })

  test('after the Policies, before the constraints: each place by name, the Allows first, the Denies after', () => {
    const index = projectRules(
      admitted(notes('notes.example.dev', true), [
        ...NOTE_WRITES,
        'class.Archive#read',
        'class.Archive#traverse',
        'class.Archive#create',
      ]),
      {},
    ).index!
    expect(index.groups.map((group) => [group.id, group.label])).toEqual([
      ['rules.who', 'Policies'],
      ['rules.globals', 'Globals'],
      ['rules.what', 'Constraints'],
    ])
    expect(globals(index)).toEqual([
      ['class.Archive#create', 'Archive.create', 'allow', 'success'],
      ['class.Author#read', 'Author.read', 'allow', 'success'],
      ['class.Note#read', 'Note.read', 'allow', 'success'],
      ['class.Note#traverse', 'Note.traverse', 'allow', 'success'],
      ['class.WrittenBy#read', 'WrittenBy.read', 'allow', 'success'],
      ['class.Archive#read', 'Archive.read', 'deny', 'danger'],
      ['class.Archive#traverse', 'Archive.traverse', 'deny', 'danger'],
    ])
    // whom each admits, on hover
    expect(index.entries.find((entry) => entry.id === 'class.Archive#read')?.title).toBe(
      'Deny · Owning Domain only',
    )
    // a Policy's place is no Global
    expect(index.entries.some((entry) => entry.id === 'class.Note#update')).toBe(false)
  })

  test('a constant the Schema stores is listed though no code is read', () => {
    const index = projectRules(admitted(notes('notes.example.dev', true), []), {}).index!
    expect(globals(index).map(([id]) => id)).toEqual([
      'class.Archive#create',
      'class.Archive#read',
      'class.Archive#traverse',
    ])
  })

  test('selected, one lights its own row on the Rules map, and its Class elsewhere', () => {
    const notesBundle = admitted(notes('notes.example.dev', true), ['class.Archive#read'])
    const rules = projectRules(notesBundle, {})
    expect(standIns(notesBundle, rules, 'class.Archive#read')).toEqual([])
    // a map that draws no rule: its cards and links alone
    const structure = {
      ...rules,
      nodes: rules.nodes.map(({ rules: _, ...node }) => node),
      links: rules.links.map(({ rules: _, ...link }) => link),
    }
    expect(standIns(notesBundle, structure, 'class.Archive#read')).toEqual(['class.Archive'])
  })
})

describe('a scope selected', () => {
  test('lights the rows of the rules it is checked at on the Rules map, what it is on elsewhere', () => {
    const origin = 'notes.example.dev'
    const notesBundle = admitted(notes(origin, true), [])
    notesBundle.overlay = {
      ...notesBundle.overlay,
      requirements: {
        status: 'declared',
        roles: [],
        scopes: [
          { kind: 'class', class: { origin, name: 'Note' }, operations: ['update', 'read'] },
        ],
      },
    }
    const scope = scopeOf(notesBundle, 'scope.class.Note')!
    expect(scopeChecks(notesBundle, scope)).toEqual([
      { op: 'read', site: 'class.Note#read' },
      { op: 'update', site: 'class.Note#update' },
    ])
    const rules = projectRules(notesBundle, {})
    expect(standIns(notesBundle, rules, scope.id)).toEqual(['class.Note#read', 'class.Note#update'])
    const structure = {
      ...rules,
      nodes: rules.nodes.map(({ rules: _, ...node }) => node),
      links: rules.links.map(({ rules: _, ...link }) => link),
    }
    expect(standIns(notesBundle, structure, scope.id)).toEqual(['class.Note'])
  })
})
