import type { FlowNode, FlowPlace } from '@shared/contracts/schema'

import { expect, test } from 'bun:test'

import { businessFlow } from './graph'

const at: FlowPlace = { file: 'fn.ts', line: 1, column: 1, endLine: 1, endColumn: 20 }
const write: FlowNode = { kind: 'step', op: 'mutation', target: 'services.service.promote', at }
const refuse: FlowNode = {
  kind: 'exit',
  exit: 'return',
  ends: true,
  value: {
    fields: {
      kind: { literal: 'rejected' },
      message: { text: ['Could not route ', { hole: 'label' }] },
    },
  },
  at,
}
const branch = (nodes: FlowNode[]): FlowNode => ({
  kind: 'branch',
  paths: [{ guard: 'when', nodes }],
  at,
})
const model = (...nodes: FlowNode[]) => businessFlow({ complete: true, nodes })

test('a forwarded refusal retains its message and the writes reaching it', () => {
  const { rows } = model(
    write,
    { kind: 'call', function: at, nodes: [branch([refuse])], at },
    { kind: 'exit', exit: 'return', value: { fields: { complete: { literal: true } } }, at },
  )
  expect(rows[1]?.side?.[0]).toMatchObject({
    name: 'Rejected',
    tone: 'half',
    detail: 'Could not route ‹label›',
    changed: ['Promote service'],
  })
  expect(rows[2]).toMatchObject({ name: 'Succeeds', detail: 'returns complete: true' })
})
test('conditional writes are possible and writes on ended sibling paths are excluded', () => {
  expect(model(branch([write]), refuse).rows.at(-1)).toMatchObject({
    changed: [],
    possible: ['Promote service'],
  })
  expect(model(branch([write, refuse]), refuse).rows.at(-1)).toMatchObject({ tone: 'no' })
  expect(
    model({ kind: 'try', at, nodes: [write], caught: [refuse] }).rows[0]?.side?.[0],
  ).toMatchObject({ tone: 'no' })
})
test('later loop passes may have changed state before a read fails', () => {
  const { rows } = model({
    kind: 'loop',
    at,
    over: at,
    item: 'pack',
    loop: 'for-of',
    nodes: [branch([refuse]), write],
  })
  expect(rows[0]?.children?.[0]?.side?.[0]).toMatchObject({
    tone: 'half',
    possible: ['Promote service'],
  })
})
test('helper returns stay local unless forwarded, unknown places remain visible', () => {
  const { rows, unknowns } = model(
    { kind: 'call', at, function: at, nodes: [{ kind: 'exit', exit: 'return', at }] },
    { kind: 'unknown', reason: 'callback', words: 'Callback runs unknown code', at },
  )
  expect(unknowns).toBe(1)
  expect(rows.map((r) => r.name)).toEqual(['Unknown', 'Succeeds'])
  expect(rows.at(-1)?.detail).not.toBe('changes nothing')
})

test('a later failure sees all completed parallel lanes and leaves sibling timing open within a lane', () => {
  const lanes: FlowNode = {
    kind: 'parallel',
    at,
    branches: [[write], [{ kind: 'step', op: 'mutation', target: 'services.route.attach', at }]],
  }
  expect(model(lanes, refuse).rows.at(-1)).toMatchObject({
    tone: 'half',
    changed: ['Promote service', 'Attach route'],
    possible: [],
  })
  const failure = model({ ...lanes, branches: [[write], [refuse]] }).rows[0]?.children?.[1]
    ?.children?.[0]
  expect(failure).toMatchObject({ tone: 'half', changed: [], possible: ['Promote service'] })
})
