import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * A handler's flow on Studio's terms: every node the facts give, in order, a callable by its key,
 * each place quoted, and nothing this Studio does not know left out. A node, a step or an exit of a
 * later format reads as an `unknown` node, and a flow that holds one is never complete.
 */
import type { FlowPlace as Span } from '../../../shared/contracts/schema'

import { handlerFlow, holdsUnknown, NOT_KNOWN } from './flow'
import { sourceQuotes } from './quotes'
import { flowWords } from './words'

const ORIGIN = 'billing.example'
const FILE = 'actions/settle.ts'
const HANDLER = { file: FILE, line: 3 }

const root = mkdtempSync(join(tmpdir(), 'studio-flow-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))
const source = `import { defineAction } from '@astrale-os/sdk/action'

export const settle = defineAction()('Invoice.settle', async (context) => {
  if (context.input.amount <= 0) {
    throw new Error('Nothing to settle')
  }
  await context.invoke('Invoice.close', { invoice: context.self })
})
`
mkdirSync(dirname(join(root, FILE)), { recursive: true })
writeFileSync(join(root, FILE), source)

const span = (line: number, column: number, endLine: number, endColumn: number): Span => ({
  file: FILE,
  line,
  column,
  endLine,
  endColumn,
})
const AT = span(7, 3, 7, 67)
const reading = { origin: ORIGIN, handler: HANDLER }
const flowOf = (nodes: readonly unknown[], complete = true) =>
  handlerFlow({ complete, nodes }, reading)

test('each node the facts give, in order, with a callable named by its key', () => {
  const facts = {
    complete: true,
    nodes: [
      {
        kind: 'branch',
        at: AT,
        paths: [
          { guard: 'when', test: AT, nodes: [{ kind: 'exit', exit: 'throw', at: AT }] },
          { guard: 'unless', test: AT, nodes: [] },
        ],
      },
      { kind: 'step', op: 'invoke', target: `${ORIGIN}:class.Invoice.method.close`, at: AT },
      { kind: 'step', op: 'invoke', target: 'crm.example:class.Payer.method.notify', at: AT },
      {
        kind: 'loop',
        loop: 'for-of',
        over: AT,
        parallel: true,
        at: AT,
        nodes: [{ kind: 'step', op: 'mutation', target: 'billing.invoice.settle', at: AT }],
      },
      {
        kind: 'try',
        at: AT,
        nodes: [{ kind: 'step', op: 'integration', target: 'ledger.record', at: AT }],
        caught: [],
        finally: [{ kind: 'step', op: 'run', step: 'notify', durable: true, at: AT }],
      },
      {
        kind: 'parallel',
        at: AT,
        branches: [[{ kind: 'step', op: 'query', target: 'billing.invoice.get', at: AT }], []],
      },
      { kind: 'call', at: AT, function: { file: FILE, line: 12 }, nodes: [] },
      { kind: 'exit', exit: 'return', at: AT },
    ],
  }
  const flow = handlerFlow(facts, reading)
  expect(flow.complete).toBe(true)
  expect(flow.nodes.map((node) => node.kind)).toEqual([
    'branch',
    'step',
    'step',
    'loop',
    'try',
    'parallel',
    'call',
    'exit',
  ])
  expect(flow.nodes[1]).toMatchObject({ kind: 'step', op: 'invoke', target: 'Invoice.close' })
  expect(flow.nodes[2]).toMatchObject({ target: 'crm.example:class.Payer.notify' })
  expect(flow.nodes[3]).toMatchObject({
    loop: 'for-of',
    parallel: true,
    nodes: [{ op: 'mutation' }],
  })
  expect(flow.nodes[4]).toMatchObject({
    caught: [],
    finally: [{ op: 'run', step: 'notify', durable: true }],
  })
  expect(flow.nodes[6]).toMatchObject({ function: { file: FILE, line: 12 }, nodes: [] })
  expect(flow.nodes[0]).toMatchObject({
    paths: [
      { guard: 'when', nodes: [{ kind: 'exit', exit: 'throw' }] },
      { guard: 'unless', nodes: [] },
    ],
  })
})

test('with the sources, a place reads as written: on one line, and as the lines it spans', () => {
  const quoted = handlerFlow(
    {
      complete: true,
      nodes: [
        {
          kind: 'branch',
          at: span(4, 3, 6, 4),
          paths: [{ guard: 'when', test: span(4, 7, 4, 32), nodes: [] }],
        },
        { kind: 'step', op: 'invoke', target: `${ORIGIN}:class.Invoice.method.close`, at: AT },
      ],
    },
    { ...reading, quotes: sourceQuotes(root) },
  )
  const [branch, step] = quoted.nodes
  if (branch?.kind !== 'branch') throw new Error('a branch first')
  expect(branch.paths[0]?.test?.text).toBe('context.input.amount <= 0')
  expect(branch.at.text).toBe(
    "if (context.input.amount <= 0) { throw new Error('Nothing to settle') }",
  )
  expect(branch.at.code).toBe(
    "if (context.input.amount <= 0) {\n  throw new Error('Nothing to settle')\n}",
  )
  expect(step?.at.text).toBe("await context.invoke('Invoice.close', { invoice: context.self })")
})

test('a place the facts do not give, or give unread, is the handler’s', () => {
  const flow = flowOf([
    { kind: 'exit', exit: 'return' },
    { kind: 'exit', exit: 'return', at: { file: FILE, line: 0 } },
    { kind: 'exit', exit: 'return', at: { file: FILE, line: 7, column: -2 } },
  ])
  const handler = { file: FILE, line: 3, column: 1, endLine: 3, endColumn: 1 }
  expect(flow.nodes.map((node) => node.at)).toEqual([
    handler,
    handler,
    { file: FILE, line: 7, column: 1, endLine: 7, endColumn: 1 },
  ])
})

test('a node, a step or an exit this Studio does not know reads as unknown, and holds its nodes', () => {
  const inner = { kind: 'step', op: 'mutation', target: 'billing.invoice.void', at: AT }
  const flow = flowOf([
    { kind: 'race', at: AT, nodes: [inner] },
    { kind: 'step', op: 'teleport', target: 'somewhere', at: AT },
    { kind: 'exit', exit: 'yield', at: AT },
  ])
  expect(flow.complete).toBe(false)
  expect(flow.nodes).toEqual([
    {
      kind: 'unknown',
      reason: NOT_KNOWN,
      words: 'does something this Studio does not know: a `race` node',
      at: AT,
      nodes: [{ kind: 'step', op: 'mutation', target: 'billing.invoice.void', at: AT }],
    },
    {
      kind: 'unknown',
      reason: NOT_KNOWN,
      words: 'does something this Studio does not know: a step that does `teleport`',
      at: AT,
    },
    {
      kind: 'unknown',
      reason: NOT_KNOWN,
      words: 'does something this Studio does not know: an exit by `yield`',
      at: AT,
    },
  ])
})

test('a guard or a loop this Studio does not know keeps its nodes, under its code', () => {
  const flow = flowOf([
    {
      kind: 'branch',
      at: AT,
      paths: [{ guard: 'matches', test: AT, nodes: [{ kind: 'exit', exit: 'return', at: AT }] }],
    },
    { kind: 'loop', loop: 'repeat', over: AT, at: AT, nodes: [] },
  ])
  expect(flow.complete).toBe(false)
  expect(flow.nodes[0]).toMatchObject({
    paths: [{ guard: 'other', code: 'matches', nodes: [{ exit: 'return' }] }],
  })
  expect(flow.nodes[1]).toMatchObject({ loop: 'other', code: 'repeat' })
})

test('a `for await` loop and a throw that passes a helper’s failure on read as the facts say', () => {
  const flow = flowOf([
    { kind: 'loop', loop: 'for-await', over: AT, at: AT, nodes: [] },
    { kind: 'exit', exit: 'throw', passes: true, at: AT },
  ])
  expect(flow.complete).toBe(true)
  expect(flow.nodes).toMatchObject([
    { kind: 'loop', loop: 'for-await' },
    { kind: 'exit', exit: 'throw', passes: true },
  ])
})

test('a flow is complete only when the facts say so and no node, at any depth, is unknown', () => {
  const unknown = { kind: 'unknown', reason: 'callee-unknown', at: AT }
  expect(flowOf([], false).complete).toBe(false)
  expect(flowOf([]).complete).toBe(true)
  // facts that call a flow complete while one of its nodes is unknown are not believed
  const deep = flowOf([
    {
      kind: 'try',
      at: AT,
      nodes: [],
      finally: [{ kind: 'loop', loop: 'while', over: AT, at: AT, nodes: [unknown] }],
    },
  ])
  expect(deep.complete).toBe(false)
  expect(holdsUnknown(deep.nodes)).toBe(true)
  expect(flowOf([{ kind: 'parallel', at: AT, branches: [[], [unknown]] }]).complete).toBe(false)
  expect(
    flowOf([{ kind: 'step', op: 'run', step: 'charge', at: AT, nodes: [unknown] }]).complete,
  ).toBe(false)
})

test('an unknown node says why in Studio’s words, and what it knows of the step', () => {
  const flow = flowOf([
    {
      kind: 'unknown',
      reason: 'target-unknown',
      op: 'invoke',
      target: `${ORIGIN}:function.notify`,
      step: 'notify',
      at: AT,
    },
    { kind: 'unknown', reason: 'opaque-call', subject: 'context', at: AT },
  ])
  expect(flow.nodes).toEqual([
    {
      kind: 'unknown',
      reason: 'target-unknown',
      words: 'runs a step whose target is unknown',
      op: 'invoke',
      target: 'notify',
      step: 'notify',
      at: AT,
    },
    {
      kind: 'unknown',
      reason: 'opaque-call',
      words: 'hands its context to a function the reading cannot read',
      subject: 'context',
      at: AT,
    },
  ])
})

test('a flow reason reads as its words; one with a subject, or one not known, as a gap does', () => {
  expect(flowWords({ reason: 'callee-unknown' })).toBe('calls a function that is unknown')
  expect(flowWords({ reason: 'recursion' })).toBe('may call itself, any number of times')
  expect(flowWords({ reason: 'escaped', subject: 'kernel' })).toBe(
    'hands its Kernel session on where the reading cannot follow',
  )
  expect(flowWords({ reason: 'later-code' })).toBe('does something the reading cannot follow')
})
