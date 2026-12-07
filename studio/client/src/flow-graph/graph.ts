/** Project the SDK's structured control flow onto the operations and outcomes a reader can act on. */
import type {
  FlowExitNode,
  FlowNode,
  FlowPlace,
  FlowStepNode,
  FlowValue,
  HandlerFlow,
} from '@shared/contracts/schema'

import type { IntegrationCall } from '../studio/schema/integrations'

import { stepName, words } from './words'

export type Tone =
  | 'read'
  | 'write'
  | 'ext'
  | 'permission'
  | 'file'
  | 'sys'
  | 'fn'
  | 'unknown'
  | 'check'
  | 'loop'
  | 'ok'
  | 'no'
  | 'half'
export interface Row {
  tone: Tone
  name: string
  at?: FlowPlace
  conditional?: boolean
  detail?: string
  children?: Row[]
  side?: Row[]
  changed?: string[]
  possible?: string[]
  /** the words on a side path's arm: `refuses`, `fails`, `ends`, `otherwise` */
  arm?: string
  /** an ending the Domain declares: a named error or a returned refusal */
  refuses?: boolean
}
/** Rows that run nothing of their own: a check, an ending. */
export const QUIET: ReadonlySet<Tone> = new Set<Tone>(['check', 'ok', 'no', 'half'])
const ENDINGS: ReadonlySet<Tone> = new Set<Tone>(['ok', 'no', 'half'])

/** The first ending a side path reaches, through the checks along it. */
function firstEnding(rows: readonly Row[]): Row | undefined {
  for (const row of rows) {
    if (ENDINGS.has(row.tone)) return row
    const nested = row.tone === 'check' && row.side ? firstEnding(row.side) : undefined
    if (nested) return nested
  }
  return undefined
}

/** What a check's side path is called on its arm, from how it ends. */
function armOf(rows: readonly Row[], guard: string | undefined): { arm?: string } {
  const end = firstEnding(rows)
  if (!end) return {}
  if (end.tone !== 'ok') return { arm: end.refuses ? 'refuses' : 'fails' }
  return { arm: guard === 'unless' || guard === 'default' ? 'otherwise' : 'ends' }
}
interface Options {
  reaches?: readonly IntegrationCall[]
  output?: readonly string[]
  workflow?: boolean
}
interface Effects {
  sure: Set<string>
  possible: Set<string>
  uncertain: boolean
}
const empty = (): Effects => ({ sure: new Set(), possible: new Set(), uncertain: false })
function join(states: Effects[]): Effects {
  return {
    sure: new Set([...(states[0]?.sure ?? [])].filter((id) => states.every((s) => s.sure.has(id)))),
    possible: new Set(states.flatMap((s) => [...s.possible])),
    uncertain: states.some((s) => s.uncertain),
  }
}
function toneOf(n: FlowStepNode): Tone {
  if (n.op === 'query') return 'read'
  if (n.op === 'mutation') return 'write'
  if (n.op === 'integration' || n.op === 'fetch') return 'ext'
  if (n.target === 'auth.can' || n.target === 'kernel.astrale.ai:class.Identity.can')
    return 'permission'
  if (n.op === 'kernel' && n.target?.startsWith('content.')) return 'file'
  return n.op === 'invoke' ? 'fn' : 'sys'
}
function text(value?: FlowValue): string | undefined {
  if (!value) return undefined
  if ('literal' in value) return String(value.literal)
  if ('text' in value)
    return value.text.map((p) => (typeof p === 'string' ? p : '‹' + p.hole + '›')).join('')
  if ('hole' in value) return '‹' + (value.hole ?? '…') + '›'
  return undefined
}
function ending(
  n: FlowExitNode,
  state: Effects,
  output: readonly string[],
  caught: boolean,
  writeName: (id: string) => string,
): Row {
  const value = n.value
  const fields = value && 'fields' in value ? value.fields : undefined
  const tag = fields?.kind && 'literal' in fields.kind ? fields.kind.literal : undefined
  const rejected = tag === 'rejected' || tag === 'refused'
  if (n.exit === 'throw' || rejected) {
    const said = fields?.reason ?? fields?.code
    const reason = said && 'literal' in said ? String(said.literal) : n.error
    const name = reason ? words(reason) : rejected ? 'Rejected' : caught ? 'Caught' : 'Fails'
    const detail =
      n.message ??
      (rejected ? text(fields?.message) : text(value)) ??
      (n.error ? 'Message unknown' : undefined)
    return {
      tone: caught ? 'sys' : state.possible.size ? 'half' : 'no',
      name,
      at: n.at,
      ...(reason || rejected ? { refuses: true } : {}),
      ...(detail ? { detail } : {}),
      ...(!caught && state.possible.size
        ? {
            changed: [...state.sure].map(writeName),
            possible: [...state.possible].filter((w) => !state.sure.has(w)).map(writeName),
          }
        : {}),
    }
  }
  let result: string | undefined
  if (fields)
    result = Object.entries(fields)
      .map(([k, v]) => ('literal' in v ? k + ': ' + String(v.literal) : k))
      .concat(value && 'open' in value && value.open ? ['…'] : [])
      .join(', ')
  else if (value && 'of' in value) result = output.join(', ') || 'unknown result'
  else result = text(value)
  const detail =
    !state.possible.size && !state.uncertain
      ? 'changes nothing'
      : result
        ? 'returns ' + result
        : value
          ? 'return value unknown'
          : undefined
  return { tone: 'ok', name: 'Succeeds', at: n.at, ...(detail ? { detail } : {}) }
}

export function childrenOf(n: FlowNode): FlowNode[] {
  switch (n.kind) {
    case 'branch':
      return n.paths.flatMap((p) => p.nodes)
    case 'try':
      return [...n.nodes, ...(n.caught ?? []), ...(n.finally ?? [])]
    case 'parallel':
      return n.branches.flat()
    case 'exit':
      return []
    default:
      return n.nodes ?? []
  }
}
function walk(nodes: readonly FlowNode[], visit: (n: FlowNode) => void) {
  for (const n of nodes) {
    visit(n)
    walk(childrenOf(n), visit)
  }
}
export function businessFlow(flow: HandlerFlow, options: Options = {}) {
  const changes = new Map<string, Row>()
  const foot: Row[] = []
  const writeName = (id: string) => changes.get(id)?.name ?? 'Unknown write'
  let unknowns = 0
  const name = (n: FlowStepNode) => stepName(n, options.reaches ?? [])
  walk(flow.nodes, (n) => {
    if (n.kind === 'unknown') unknowns++
    if (n.kind === 'loop' && n.loop === 'other') unknowns++
    if (n.kind === 'branch') unknowns += n.paths.filter((p) => p.guard === 'other').length
    if (
      n.kind === 'step' &&
      (n.op === 'mutation' ||
        n.op === 'integration' ||
        (n.op === 'kernel' && n.target === 'content.upload'))
    )
      changes.set(n.op + ':' + n.target, { tone: toneOf(n), name: name(n), at: n.at })
  })
  interface Context {
    conditional?: boolean
    helper?: Effects[]
    failed?: Effects[]
    caught?: boolean
    breaks?: Effects[]
    continues?: Effects[]
    summary?: boolean
    cleanupPending?: boolean
    /** a failure told as a plain `Fails`: the cleanup a workflow runs before it fails */
    plain?: boolean
  }
  function project(
    nodes: readonly FlowNode[],
    start: Effects,
    ctx: Context,
  ): { rows: Row[]; next: Effects | undefined } {
    const rows: Row[] = []
    let next: Effects | undefined = join([start])
    let skipsItems = false
    for (const n of nodes) {
      if (!next) break
      const state: Effects = next
      switch (n.kind) {
        case 'unknown':
          rows.push({ tone: 'unknown', name: 'Unknown', detail: n.words, at: n.at })
          state.uncertain = true
          ctx.failed?.push(join([state]))
          const nested = project(n.nodes ?? [], state, ctx)
          rows.push(...nested.rows)
          next = nested.next ? join([state, nested.next]) : state
          break
        case 'step': {
          ctx.failed?.push(join([state]))
          const row: Row = {
            tone: toneOf(n),
            name: name(n),
            at: n.at,
            ...(ctx.conditional || skipsItems ? { conditional: true } : {}),
          }
          if (n.op !== 'run' || !n.nodes?.length) rows.push(row)
          if (n.op === 'mutation' || (n.op === 'kernel' && n.target === 'content.upload')) {
            const id = n.op + ':' + n.target
            state.sure.add(id)
            state.possible.add(id)
          }
          if (
            ['integration', 'invoke', 'fetch', 'background', 'schedule'].includes(n.op) &&
            row.tone !== 'permission'
          )
            state.uncertain = true
          if (n.nodes) {
            const local: Effects[] = []
            const nested = project(n.nodes, state, { ...ctx, helper: local })
            rows.push(...nested.rows)
            const continues = [...local, ...(nested.next ? [nested.next] : [])]
            next = continues.length ? join(continues) : undefined
          }
          break
        }
        case 'call': {
          const local: Effects[] = []
          const nested = project(n.nodes, state, { ...ctx, helper: local })
          rows.push(...nested.rows)
          const continues = [...local, ...(nested.next ? [nested.next] : [])]
          next = continues.length ? join(continues) : undefined
          break
        }
        case 'exit': {
          if (n.exit === 'break' || n.exit === 'continue') {
            const jumps = n.exit === 'break' ? ctx.breaks : ctx.continues
            jumps?.push(state)
          } else if (n.exit === 'throw') {
            ctx.failed?.push(state)
            // a throw that passes on a helper's named failure, or a bare rethrow, tells nothing new
            const told = n.passes || (n.rethrows && rows.every((row) => QUIET.has(row.tone)))
            if (told && !ctx.plain) {
              next = undefined
              break
            }
            const end = ctx.plain
              ? { tone: 'no' as const, name: 'Fails', at: n.at }
              : ending(n, state, [], ctx.caught === true, writeName)
            if (ctx.cleanupPending)
              end.detail = [end.detail, 'Subject to cleanup'].filter(Boolean).join(' · ')
            rows.push(end)
          } else if (n.passes) {
            // The ending was shown where the returned value was made.
          } else if (ctx.helper && !n.ends) ctx.helper.push(state)
          else {
            const end = ending(n, state, options.output ?? [], false, writeName)
            if (ctx.cleanupPending) end.name = 'Returns before cleanup'
            rows.push(end)
          }
          next = undefined
          break
        }
        case 'branch': {
          const paths = n.paths.map((p) => project(p.nodes, state, { ...ctx, conditional: true }))
          const falls: Effects[] = paths.flatMap((p) => (p.next ? [p.next] : []))
          const exhaustive =
            n.paths.some((p) => p.guard === 'default') ||
            (n.paths.some((p) => p.guard === 'when') && n.paths.some((p) => p.guard === 'unless'))
          if (!exhaustive) falls.push(state)
          next = falls.length ? join(falls) : undefined
          if (
            (ctx.breaks || ctx.continues) &&
            n.paths.some((p) =>
              p.nodes.some(
                (child) =>
                  child.kind === 'exit' && (child.exit === 'break' || child.exit === 'continue'),
              ),
            )
          )
            skipsItems = true
          for (const [i, path] of paths.entries()) {
            if (n.paths[i]?.guard === 'other')
              rows.push({ tone: 'unknown', name: 'Unknown check', at: n.at })
            if (!path.rows.length) continue
            const at = n.paths[i]?.test ?? n.at
            if (path.next && path.rows.every((row) => !['ok', 'no', 'half'].includes(row.tone)))
              rows.push(...path.rows)
            else
              rows.push({
                tone: 'check',
                name: n.gate?.label?.text ?? 'Check',
                at,
                side: path.rows,
                ...armOf(path.rows, n.paths[i]?.guard),
              })
          }
          break
        }
        case 'loop': {
          // A failure on a later pass can follow a write on an earlier one.
          const breaks: Effects[] = [],
            continues: Effects[] = []
          const first = project(n.nodes, state, {
            ...ctx,
            failed: [],
            helper: [],
            breaks,
            continues,
            summary: true,
          })
          const repeat = join([state, ...continues, ...(first.next ? [first.next] : [])])
          const later = ctx.summary
            ? first
            : project(n.nodes, repeat, { ...ctx, breaks: [], continues: [] })
          if (n.loop === 'other')
            rows.push({ tone: 'unknown', name: 'Unknown loop condition', at: n.at })
          if (later.rows.length)
            rows.push({
              tone: 'loop',
              name: n.item ? 'For each ' + n.item : 'Repeat',
              at: n.at,
              children: later.rows,
            })
          next = join([repeat, ...breaks])
          break
        }
        case 'try': {
          const failures: Effects[] = []
          const rethrows = n.caught?.at(-1)
          let replacesFailure = false
          walk(n.caught?.slice(0, -1) ?? [], (part) => {
            if (part.kind === 'exit' && !part.rethrows) replacesFailure = true
          })
          const propagates =
            rethrows?.kind === 'exit' && rethrows.rethrows === true && !replacesFailure
          const protectedContext = n.finally?.length ? { ...ctx, cleanupPending: true } : ctx
          const body = project(
            n.nodes,
            state,
            n.caught
              ? {
                  ...protectedContext,
                  failed: failures,
                  caught: !propagates || ctx.caught === true,
                }
              : protectedContext,
          )
          rows.push(...body.rows)
          next = body.next
          if (n.caught) {
            const catchState = join(failures.length ? failures : [state])
            const recovery = project(n.caught, catchState, {
              ...protectedContext,
              conditional: true,
            })
            const gate = n.caught[0]
            const cleanup =
              options.workflow &&
              gate?.kind === 'branch' &&
              gate.gate?.workflowFailure === 'cancelled-or-exhausted' &&
              n.caught.length === 2 &&
              propagates
            if (cleanup && gate?.kind === 'branch') {
              if (!ctx.summary)
                foot.push(
                  ...project(
                    [...(gate.paths.find((p) => p.guard === 'when')?.nodes ?? []), rethrows],
                    catchState,
                    { ...ctx, plain: true },
                  ).rows,
                )
            } else if (recovery.rows.length) {
              // a recovery that only checks the failure reads as what that check ends in
              const [only] = recovery.rows
              const side =
                recovery.rows.length === 1 && only?.tone === 'check' && only.side
                  ? only.side
                  : recovery.rows
              const last = body.rows.length === 1 ? body.rows[0] : undefined
              if (
                last &&
                !last.side &&
                !last.children &&
                !['ok', 'no', 'half', 'unknown'].includes(last.tone)
              ) {
                last.side = side
                last.arm = 'fails'
              } else rows.push({ tone: 'check', name: 'If it fails', at: n.at, side, arm: 'fails' })
            }
            const onward = [next, recovery.next].filter((s): s is Effects => s !== undefined)
            next = onward.length ? join(onward) : undefined
          }
          if (n.finally) {
            const final = project(n.finally, next ?? state, ctx)
            rows.push({ tone: 'sys', name: 'Always', at: n.at, children: final.rows })
            if (next) next = final.next
          }
          break
        }
        case 'parallel': {
          // A lane can finish before its siblings. Only completed writes are certain; writes
          // from other lanes can already have happened when this one fails.
          const laneWrites = n.branches.map((part) => {
            const ids = new Set<string>()
            walk(part, (node) => {
              if (
                node.kind === 'step' &&
                (node.op === 'mutation' ||
                  (node.op === 'kernel' && node.target === 'content.upload'))
              )
                ids.add(node.op + ':' + node.target)
            })
            return ids
          })
          const lanes = n.branches.map((part, index) => {
            const entering = join([state])
            for (const [i, ids] of laneWrites.entries())
              if (i !== index) for (const id of ids) entering.possible.add(id)
            const returns: Effects[] = []
            const lane = project(part, entering, { ...ctx, helper: returns })
            const succeeds = [...returns, ...(lane.next ? [lane.next] : [])]
            return { ...lane, next: succeeds.length ? join(succeeds) : undefined }
          })
          rows.push({
            tone: 'sys',
            name: 'In parallel',
            at: n.at,
            children: lanes.flatMap((p, i) => [
              { tone: 'sys' as const, name: 'Path ' + (i + 1), children: p.rows },
            ]),
          })
          const completed = lanes.flatMap((p) => (p.next ? [p.next] : []))
          next = completed.length === lanes.length ? join([state, ...completed]) : undefined
          if (next) for (const lane of completed) for (const id of lane.sure) next.sure.add(id)
          break
        }
      }
    }
    return { rows, next }
  }
  const main = project(flow.nodes, empty(), {})
  if (main.next) {
    main.rows.push({
      tone: 'ok',
      name: 'Succeeds',
      ...(!main.next.possible.size && !main.next.uncertain ? { detail: 'changes nothing' } : {}),
    })
  }
  return { rows: main.rows, changes: [...changes.values()], foot, unknowns }
}
