import type { FlowNode, FlowPlace } from '@shared/contracts/schema'

import { expect, test } from 'bun:test'

import { businessFlow } from './graph'
import { firstSentence, integrationStep } from './words'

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

const thrown = (error: string, extra: Partial<FlowNode> = {}): FlowNode =>
  ({ kind: 'exit', exit: 'throw', error, message: error + ' said', at, ...extra }) as FlowNode
const rethrow: FlowNode = { kind: 'exit', exit: 'throw', rethrows: true, at }

test('a throw that passes on a helper’s failure, or a bare rethrow, adds no ending of its own', () => {
  const helper: FlowNode = {
    kind: 'call',
    function: at,
    nodes: [branch([thrown('EMPTY')]), thrown('GONE')],
    at,
  }
  const { rows } = model(helper, { kind: 'exit', exit: 'throw', passes: true, at })
  expect(rows.map((row) => row.name)).toEqual(['Check', 'Gone'])
  const recovered = model({
    kind: 'try',
    at,
    nodes: [write],
    caught: [branch([thrown('CHANGED')]), rethrow],
  })
  expect(recovered.rows[0]).toMatchObject({ name: 'Promote service', arm: 'fails' })
  expect(recovered.rows[0]?.side?.map((row) => row.name)).toEqual(['Changed'])
})
test('a check’s arm says how its path ends: a refusal, a failure, an end, or otherwise', () => {
  const ends: FlowNode = { kind: 'exit', exit: 'return', at }
  const fails: FlowNode = { kind: 'exit', exit: 'throw', at }
  const otherwise: FlowNode = {
    kind: 'branch',
    paths: [
      { guard: 'when', nodes: [] },
      { guard: 'unless', nodes: [write, ends] },
    ],
    at,
  }
  const { rows } = model(
    branch([thrown('EMPTY')]),
    branch([fails]),
    branch([ends]),
    otherwise,
    write,
  )
  expect(rows.map((row) => row.arm)).toEqual([
    'refuses',
    'fails',
    'ends',
    'otherwise',
    undefined,
    undefined,
  ])
})
test('a refusal returned with a `code` is named by it', () => {
  const coded: FlowNode = {
    kind: 'exit',
    exit: 'return',
    ends: true,
    value: { fields: { kind: { literal: 'rejected' }, code: { literal: 'NOT_FOUND' } } },
    at,
  }
  expect(model(branch([coded])).rows[0]?.side?.[0]).toMatchObject({ name: 'Not found', tone: 'no' })
})
test('an Integration call reads by its Provider and the kind of service the contract names', () => {
  const provider = (known: boolean, name: string) => ({ known, name, title: '' })
  expect(
    integrationStep({
      contract: 'Deployment hosting',
      operation: 'route',
      provider: provider(true, 'Cloudflare'),
    }),
  ).toBe('Cloudflare hosting: route')
  expect(
    integrationStep({
      contract: 'Ledger',
      operation: 'recordPayment',
      provider: provider(false, 'Unknown'),
    }),
  ).toBe('Ledger: record payment')
  expect(
    integrationStep({ contract: 'GitHub', operation: 'read', provider: provider(true, 'GitHub') }),
  ).toBe('GitHub: read')
  expect(
    integrationStep({
      contract: 'Ledger',
      operation: 'record',
      provider: provider(true, 'Acme Ledger'),
    }),
  ).toBe('Acme Ledger: record')
})
test('a doc comment reads as its first sentence, cut where a colon opens its details', () => {
  expect(firstSentence('Copy it, one Pack a Step, as the Domain: nothing is read. More.')).toBe(
    'Copy it, one Pack a Step, as the Domain.',
  )
  expect(firstSentence('Make it current.  Then more.')).toBe('Make it current.')
  expect(firstSentence('Settle: record it, then tell who listens.')).toBe(
    'Settle: record it, then tell who listens.',
  )
  expect(firstSentence(undefined)).toBeUndefined()
})
