/**
 * A handler's flow on Studio's terms: each step, branch, loop, `try` block, parallel lane, helper
 * call and exit the facts give, in their order, a callable named by its key in Studio's terms and,
 * where Studio has the sources, each place quoted.
 *
 * The facts' codes are open, and Studio leaves out what it does not know elsewhere; not here. A
 * flow that left a node out would read as complete while something runs there, so a node, a step,
 * an exit or a reason this Studio does not know reads as an `unknown` node, with what the facts say
 * of it, and a guard or a loop it does not know keeps its nodes under `other`. A flow is complete
 * only when the facts say so and Studio's own reading holds no unknown node.
 */
import type { Location } from '../../../../src/lib/behavior'
import type {
  FlowExitKind,
  FlowGuard,
  FlowLoopKind,
  FlowNode,
  FlowPath,
  FlowPlace,
  FlowStepOp,
  FlowValue,
  HandlerFlow,
} from '../../../shared/contracts/schema'
import type { Quotes } from './quotes'

import { callableKeyOf } from '../../source/release'
import { flowWords } from './words'

const OPS: readonly FlowStepOp[] = [
  'query',
  'mutation',
  'invoke',
  'integration',
  'kernel',
  'schedule',
  'run',
  'sleep',
  'signal',
  'background',
  'fetch',
]
const GUARDS: readonly FlowGuard[] = ['when', 'unless', 'case', 'default', 'nullish', 'defined']
const LOOPS: readonly FlowLoopKind[] = [
  'for-of',
  'for-await',
  'for-in',
  'for',
  'while',
  'do',
  'each',
]
const EXITS: readonly FlowExitKind[] = ['return', 'throw', 'break', 'continue']

/** The reason an `unknown` node gives for a node or a code this Studio does not know. */
export const NOT_KNOWN = 'not-known'

const isOne = <Code extends string>(codes: readonly Code[], code: unknown): code is Code =>
  (codes as readonly unknown[]).includes(code)

/** What maps a flow: the Domain's origin, the place to fall back on, the sources' quotes. */
export interface FlowReading {
  doc?: string
  errors?: unknown
  origin: string
  /** where the handler is: a node that names no place of its own is placed there */
  handler: Location
  quotes?: Quotes | undefined
}

/** The flow `flow` on Studio's terms. */
export function handlerFlow(facts: unknown, reading: FlowReading): HandlerFlow {
  const flow = fields(facts)
  const nodes = flowNodes(flow.nodes, reading)
  return {
    ...(reading.doc ? { doc: reading.doc } : {}),
    complete: flow.complete === true && !holdsUnknown(nodes),
    nodes,
  }
}

/** Whether `nodes` hold an `unknown` node, at any depth. */
export function holdsUnknown(nodes: readonly FlowNode[]): boolean {
  return nodes.some((node) => {
    switch (node.kind) {
      case 'unknown':
        return true
      case 'branch':
        return node.paths.some((path) => path.guard === 'other' || holdsUnknown(path.nodes))
      case 'try':
        return [node.nodes, node.caught ?? [], node.finally ?? []].some(holdsUnknown)
      case 'parallel':
        return node.branches.some(holdsUnknown)
      case 'step':
        return holdsUnknown(node.nodes ?? [])
      case 'loop':
        return node.loop === 'other' || holdsUnknown(node.nodes)
      case 'call':
        return holdsUnknown(node.nodes)
      case 'exit':
        return false
    }
  })
}

function flowNodes(nodes: unknown, reading: FlowReading): FlowNode[] {
  return Array.isArray(nodes)
    ? nodes.map((node) => flowNode(fields(node), reading))
    : [notKnown({}, 'unread steps', reading)]
}

function flowNode(node: Record<string, unknown>, reading: FlowReading): FlowNode {
  const at = place(node.at, reading)
  switch (node.kind) {
    case 'step': {
      if (!isOne(OPS, node.op)) return notKnown(node, `a step that does \`${node.op}\``, reading)
      const nodes = node.nodes === undefined ? undefined : flowNodes(node.nodes, reading)
      return {
        kind: 'step',
        op: node.op,
        ...target(node.op, typeof node.target === 'string' ? node.target : undefined, reading),
        ...(typeof node.step !== 'string' ? {} : { step: node.step }),
        ...(node.durable === true ? { durable: true } : {}),
        at,
        ...(nodes && nodes.length > 0 ? { nodes } : {}),
      }
    }
    case 'branch': {
      if (!Array.isArray(node.paths)) return notKnown(node, 'unread paths', reading)
      const gate = fields(node.gate)
      const label = fields(gate.label)
      return {
        ...(typeof gate.id === 'string'
          ? {
              gate: {
                id: gate.id,
                ...(typeof gate.workflowFailure === 'string'
                  ? { workflowFailure: gate.workflowFailure }
                  : {}),
                ...(typeof label.source === 'string'
                  ? {
                      label: {
                        source: label.source,
                        ...(typeof label.text === 'string' ? { text: label.text } : {}),
                      },
                    }
                  : {}),
              },
            }
          : {}),
        kind: 'branch',
        at,
        paths: node.paths.map((entry): FlowPath => {
          const path = fields(entry)
          return {
            ...(isOne(GUARDS, path.guard)
              ? { guard: path.guard }
              : { guard: 'other', code: String(path.guard) }),
            ...(path.test ? { test: place(path.test, reading) } : {}),
            ...(Array.isArray(path.also) && path.also.length
              ? { also: path.also.map((each) => place(each, reading)) }
              : {}),
            nodes: flowNodes(path.nodes, reading),
          }
        }),
      }
    }
    case 'loop':
      return {
        kind: 'loop',
        ...(typeof node.item === 'string' ? { item: node.item } : {}),
        ...(isOne(LOOPS, node.loop)
          ? { loop: node.loop }
          : { loop: 'other', code: String(node.loop) }),
        over: place(node.over, reading),
        ...(node.parallel === true ? { parallel: true } : {}),
        at,
        nodes: flowNodes(node.nodes, reading),
      }
    case 'try':
      return {
        kind: 'try',
        at,
        nodes: flowNodes(node.nodes, reading),
        ...(node.caught ? { caught: flowNodes(node.caught, reading) } : {}),
        ...(node.finally ? { finally: flowNodes(node.finally, reading) } : {}),
      }
    case 'parallel':
      if (!Array.isArray(node.branches)) return notKnown(node, 'unread parallel paths', reading)
      return {
        kind: 'parallel',
        at,
        branches: node.branches.map((branch) => flowNodes(branch, reading)),
      }
    case 'call': {
      const fn = place(node.function, reading)
      return {
        kind: 'call',
        at,
        function: { file: fn.file, line: fn.line },
        nodes: flowNodes(node.nodes, reading),
      }
    }
    case 'exit':
      if (!isOne(EXITS, node.exit)) return notKnown(node, `an exit by \`${node.exit}\``, reading)
      return {
        kind: 'exit',
        exit: node.exit,
        ...(typeof node.error === 'string' ? { error: node.error } : {}),
        ...declaredMessage(node.error, reading.errors),
        ...(node.value === undefined ? {} : { value: exitValue(node.value, reading) }),
        ...(node.ends === true ? { ends: true } : {}),
        ...(node.passes === true ? { passes: true } : {}),
        ...(node.rethrows === true ? { rethrows: true } : {}),
        at,
      }
    case 'unknown': {
      const nodes = node.nodes === undefined ? undefined : flowNodes(node.nodes, reading)
      return {
        kind: 'unknown',
        reason: String(node.reason),
        words: flowWords({
          reason: String(node.reason),
          ...(typeof node.subject === 'string' ? { subject: node.subject } : {}),
        }),
        ...(typeof node.subject !== 'string' ? {} : { subject: node.subject }),
        ...(typeof node.op !== 'string' ? {} : { op: node.op }),
        ...(typeof node.op !== 'string'
          ? {}
          : target(node.op, typeof node.target === 'string' ? node.target : undefined, reading)),
        ...(typeof node.step !== 'string' ? {} : { step: node.step }),
        at,
        ...(nodes && nodes.length > 0 ? { nodes } : {}),
      }
    }
    default: {
      const kind = (node as { kind?: unknown }).kind
      return notKnown(node, `a \`${String(kind)}\` node`, reading)
    }
  }
}

/** A node this Studio does not know, as an `unknown` one: what it says, and what it holds. */
function notKnown(node: unknown, what: string, reading: FlowReading): FlowNode {
  const fields = (node ?? {}) as Record<string, unknown>
  const nodes = fields.nodes === undefined ? [] : flowNodes(fields.nodes, reading)
  return {
    kind: 'unknown',
    reason: NOT_KNOWN,
    words: `does something this Studio does not know: ${what}`,
    at: place(fields.at, reading),
    ...(nodes.length > 0 ? { nodes } : {}),
  }
}

/** A step's target on Studio's terms: a callable by its key, anything else as the facts name it. */
function target(op: string, written: string | undefined, reading: FlowReading) {
  if (written === undefined) return {}
  return { target: op === 'invoke' ? callableKeyOf(reading.origin, written) : written }
}

/** A place, quoted where the sources are at hand; one the facts do not give, the handler's. */
function place(at: unknown, reading: FlowReading): FlowPlace {
  const given = (at ?? {}) as Partial<FlowPlace>
  const whole = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 1
  if (typeof given.file !== 'string' || !whole(given.line)) {
    const { file, line } = reading.handler
    return { file, line, column: 1, endLine: line, endColumn: 1 }
  }
  const span: FlowPlace = {
    file: given.file,
    line: given.line,
    column: whole(given.column) ? given.column : 1,
    endLine: whole(given.endLine) ? given.endLine : given.line,
    endColumn: whole(given.endColumn) ? given.endColumn : 1,
  }
  const quoted = reading.quotes?.span(span) ?? {}
  return {
    ...span,
    ...(quoted.code ? { code: quoted.code } : {}),
    ...(quoted.text ? { text: quoted.text } : {}),
  }
}

function fields(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

function declaredMessage(code: unknown, errors: unknown) {
  const message = typeof code === 'string' ? fields(fields(errors)[code]).message : undefined
  return typeof message === 'string' ? { message } : {}
}

function exitValue(value: unknown, reading: FlowReading): FlowValue {
  const data = fields(value)
  const literal = data.literal
  if (
    literal === null ||
    typeof literal === 'string' ||
    typeof literal === 'boolean' ||
    typeof literal === 'number'
  )
    return { literal }
  if (Array.isArray(data.text))
    return {
      text: data.text.map((part) =>
        typeof part === 'string' ? part : { hole: String(fields(part).hole ?? '…') },
      ),
    }
  if (data.fields && typeof data.fields === 'object')
    return {
      fields: Object.fromEntries(
        Object.entries(data.fields).map(([k, v]) => [k, exitValue(v, reading)]),
      ),
      ...(data.open === true ? { open: true } : {}),
    }
  if (data.of) return { of: place(data.of, reading) }
  return { hole: typeof data.hole === 'string' ? data.hole : null }
}
