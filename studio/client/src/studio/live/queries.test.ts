import type { DefinitionLink, SchemaRevision, StudioSchemaBundle } from '@shared/contracts/schema'

import { expect, test } from 'bun:test'

import { liveQueriesOf } from './queries'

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
const installed = (revision: SchemaRevision | undefined, extension: 'none' | 'read' = 'none') =>
  bundle({
    installed: {
      instance: 'demo',
      origin: 'tasks.example',
      ...(revision === undefined ? {} : { revision }),
      extension,
    },
  })

test('the Project’s Queries are listed while the instance runs the Schema they were written to', () => {
  expect(liveQueriesOf(installed(REVISION), draft).queries.map((each) => each.id)).toEqual(['open'])
})

test('none is listed from the code once the instance runs another version, and it says why', () => {
  expect(liveQueriesOf(installed(OTHER), draft)).toEqual({
    queries: [],
    hint: 'demo runs another version of this Domain.',
  })
  expect(liveQueriesOf(installed(undefined), draft).queries).toEqual([])
  expect(liveQueriesOf(installed(REVISION), undefined).queries).toEqual([])
})

test('the Queries the instance gives are its own, whatever the code says', () => {
  const given = installed(OTHER, 'read')
  given.overlay.definitions.push(query('deployed'))
  expect(liveQueriesOf(given, draft).queries.map((each) => each.id)).toEqual(['deployed'])
})
