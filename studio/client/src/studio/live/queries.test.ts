import type {
  DefinitionEffect,
  DefinitionLink,
  SchemaRevision,
  StudioSchemaBundle,
} from '@shared/contracts/schema'

import { expect, test } from 'bun:test'

import { deskBundle, QUERIES } from '../data/__tests__/desk'
import { liveQueriesOf, rootsOf, titleOf } from './queries'

const REVISION: SchemaRevision = `sha256:${'a'.repeat(64)}`
const OTHER: SchemaRevision = `sha256:${'b'.repeat(64)}`

const query = (id: string) => ({ kind: 'query', id, name: id, file: 'q.ts' }) as DefinitionLink

function bundle(input: Partial<StudioSchemaBundle>): StudioSchemaBundle {
  return {
    domainId: 'tasks',
    renderFingerprint: 'r',
    schemaMode: 'canonical-admitted',
    ir: null,
    overlay: { handlerLinks: [], definitions: [], integrations: [], sourceSpans: {} },
    error: null,
    extractedAt: '',
    ...input,
  } as StudioSchemaBundle
}

const draft = bundle({
  schemaRevision: REVISION,
  overlay: { handlerLinks: [], definitions: [query('open')], integrations: [], sourceSpans: {} },
})
const installed = (revision: SchemaRevision | undefined, behaviorData: 'none' | 'read' = 'none') =>
  bundle({
    installed: {
      instance: 'demo',
      origin: 'tasks.example',
      ...(revision === undefined ? {} : { revision }),
    },
    behaviorData,
  })

test('the Project’s Queries are listed while the instance runs the Schema they were written to', () => {
  expect(liveQueriesOf(installed(REVISION), draft).queries.map((each) => each.id)).toEqual(['open'])
})

test('none is listed from the code once the instance runs another version, and it says why', () => {
  expect(liveQueriesOf(installed(OTHER), draft)).toEqual({
    queries: [],
    hint: 'This deployment publishes no Queries, and demo runs another version than this code.',
  })
  expect(liveQueriesOf(installed(undefined), draft).queries).toEqual([])
  expect(liveQueriesOf(installed(REVISION), undefined).queries).toEqual([])
})

test('the Queries the instance gives are its own, whatever the code says', () => {
  const given = installed(OTHER, 'read')
  given.overlay.definitions.push(query('deployed'))
  expect(liveQueriesOf(given, draft).queries.map((each) => each.id)).toEqual(['deployed'])
})

test('a Query starts from each Class it reads as a root, a relationship from its first end', () => {
  const desk = deskBundle()
  const read = (cls: string, role: 'root' | 'traverse' = 'root'): DefinitionEffect => ({
    kind: 'read',
    class: cls,
    verb: 'where',
    file: 'q.ts',
    line: 1,
    role,
  })
  const startsOf = (...effects: DefinitionEffect[]) =>
    rootsOf(desk, { ...QUERIES.labels, effects }).map((ref) => ref.name)
  expect(rootsOf(desk, QUERIES.ticketsOfDesk).map((ref) => ref.name)).toEqual(['Ticket'])
  expect(startsOf(read('desk_holds_ticket'), read('Label'))).toEqual(['Desk', 'Label'])
  // what the Schema does not declare, or reads on the way, starts nothing
  expect(startsOf(read('Ghost'), read('Desk', 'traverse'), read('Label'))).toEqual(['Label'])
  expect(startsOf()).toEqual([])
})

test('a Query is titled by its name, in words', () => {
  expect(titleOf(QUERIES.ticketsOfDesk)).toBe('Tickets of desk')
  expect(titleOf({ id: 'desk.open-tickets' })).toBe('Open tickets')
})
