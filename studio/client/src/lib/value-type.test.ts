import { expect, test } from 'bun:test'

import { describe } from './value-type'

test('recognizes the DSL Node path value schema as a reference', () => {
  expect(
    describe({
      $ref: 'https://schemas.astrale.ai/graph/1/node-path',
      'x-astrale-path': {
        target: 'node',
        cardinality: 'one',
        accepts: [{ origin: 'example.test', kind: 'class', name: 'Issue' }],
      },
    }),
  ).toMatchObject({ kind: 'ref' })
})
