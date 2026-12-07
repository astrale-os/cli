import type { FlowPlace } from '@shared/contracts/schema'
import type { ReactNode } from 'react'

import {
  ArrowDownToLine,
  ArrowUpRight,
  Check,
  CircleHelp,
  Code2,
  CornerDownLeft,
  Eye,
  GitFork,
  LockKeyhole,
  Pencil,
  Play,
  Repeat2,
  TriangleAlert,
  X,
} from 'lucide-react'

import { businessFlow, type Row, type Tone } from './graph'
import { placeTitle } from './words'
import './flow-graph.css'

const glyphs = {
  read: Eye,
  write: Pencil,
  ext: ArrowUpRight,
  permission: LockKeyhole,
  file: ArrowDownToLine,
  sys: Code2,
  fn: GitFork,
  unknown: CircleHelp,
  check: CircleHelp,
  loop: Repeat2,
  ok: Check,
  no: X,
  half: TriangleAlert,
}
export function KindIcon({
  kind,
  size = 16,
  className,
}: {
  kind: Tone
  size?: number
  className?: string
}) {
  const Glyph = glyphs[kind]
  return <Glyph aria-hidden size={size} className={className} />
}
export function FlowStanding({ complete, unknowns }: { complete: boolean; unknowns: number }) {
  if (complete && !unknowns) return null
  return (
    <span data-flow-standing="incomplete" className="bf-standing">
      {unknowns ? '? ' + unknowns + ' unknown' : '? Unknown'}
    </span>
  )
}

type Open = ((place: FlowPlace) => void) | undefined
/** each change's kind, by the name the flow gives it */
type Kinds = ReadonlyMap<string, Tone>

/** What a row stands for in the code: its line on hover, the code a click away. */
function Source({
  at,
  label,
  open,
  className,
  children,
}: {
  at: FlowPlace | undefined
  label: string
  open: Open
  className: string
  children: ReactNode
}) {
  const title = at && placeTitle(at)
  return at && open ? (
    <button
      type="button"
      className={className + ' bf-source'}
      title={title}
      aria-label={label}
      onClick={() => open(at)}
    >
      {children}
    </button>
  ) : (
    <span className={className} title={title}>
      {children}
    </span>
  )
}

const isEnding = (row: Row) => row.tone === 'ok' || row.tone === 'no' || row.tone === 'half'

/** One way a side path goes: the steps it runs, then how it ends; no ending where it goes on. */
interface Line {
  chips: Row[]
  end?: Row
}
function linesOf(rows: readonly Row[], before: Row[] = []): Line[] {
  const lines: Line[] = []
  let chips = [...before]
  for (const row of rows) {
    if (isEnding(row)) return [...lines, { chips, end: row }]
    if (row.tone === 'check') {
      if (row.side) lines.push(...linesOf(row.side, chips))
      continue
    }
    chips = [...chips, row]
    if (row.side) lines.push(...linesOf(row.side, chips))
    if (row.children) lines.push(...linesOf(row.children, chips).filter((line) => line.end))
  }
  return chips.length > before.length ? [...lines, { chips }] : lines
}

function Chip({
  row,
  open,
  small,
}: {
  row: Pick<Row, 'tone' | 'name' | 'at'>
  open: Open
  small?: boolean
}) {
  return (
    <Source
      at={row.at}
      label={row.name}
      open={open}
      className={'bf-chip bf-' + row.tone + (small ? ' bf-chip-small' : '')}
    >
      <span className="bf-icon">
        <KindIcon kind={row.tone} size={small ? 10 : 13} />
      </span>
      {row.name}
    </Source>
  )
}

const MARKS: Partial<Record<string, string>> = { ok: '✓', no: '✕', half: '!' }

/** How the call ends: green at the end of the spine, grey where a side path ends without failing. */
function End({ row, open, kinds, final }: { row: Row; open: Open; kinds: Kinds; final?: boolean }) {
  const tone = row.tone === 'ok' && !final ? 'none' : row.tone
  const changes = (names: readonly string[]) =>
    names.map((name) => (
      <Chip key={name} row={{ tone: kinds.get(name) ?? 'write', name }} open={undefined} small />
    ))
  return (
    <span data-flow-mark={row.tone} className={'bf-end bf-end-' + tone}>
      <Source at={row.at} label={row.name} open={open} className="bf-end-title">
        <i aria-hidden>{MARKS[tone] ?? '–'}</i>
        <strong>{row.name}</strong>
      </Source>
      {row.detail && <span className="bf-end-detail">{row.detail}</span>}
      {!!row.changed?.length && (
        <span className="bf-end-changed">⚠ already changed {changes(row.changed)}</span>
      )}
      {!!row.possible?.length && (
        <span className="bf-end-changed">⚠ may already have changed {changes(row.possible)}</span>
      )}
    </span>
  )
}

function Chain({ line, open, kinds }: { line: Line; open: Open; kinds: Kinds }) {
  return (
    <div className="bf-chain">
      {line.chips.map((chip, at) => (
        <span className="bf-link" key={at}>
          <Chip row={chip} open={open} />
          {(line.end || at < line.chips.length - 1) && (
            <span className="bf-to" aria-hidden>
              →
            </span>
          )}
        </span>
      ))}
      {line.end ? (
        <End row={line.end} open={open} kinds={kinds} />
      ) : (
        <span className="bf-goes-on" title="then goes on">
          <CornerDownLeft aria-label="then goes on" size={14} />
        </span>
      )}
    </div>
  )
}

function Side({ row, open, kinds }: { row: Row; open: Open; kinds: Kinds }) {
  const lines = linesOf(row.side ?? [])
  if (!lines.length) return <span />
  return (
    <div className="bf-side">
      <span className="bf-arm">{row.arm && <small>{row.arm}</small>}</span>
      <div className="bf-lines">
        {lines.map((line, index) => (
          <Chain key={index} line={line} open={open} kinds={kinds} />
        ))}
      </div>
    </div>
  )
}

function Rows({ rows, open, kinds }: { rows: readonly Row[]; open: Open; kinds: Kinds }) {
  return (
    <ol className="bf-list">
      {rows.map((row, index) => {
        if (row.children)
          return (
            <li key={index} data-flow-mark={row.tone} className="bf-row bf-boxed">
              <div className={'bf-box bf-' + row.tone}>
                <Source at={row.at} label={row.name} open={open} className="bf-box-title">
                  <KindIcon kind={row.tone} size={14} />
                  {row.name}
                </Source>
                <Rows rows={row.children} open={open} kinds={kinds} />
              </div>
            </li>
          )
        if (isEnding(row))
          return (
            <li key={index} className="bf-row bf-fin">
              <End row={row} open={open} kinds={kinds} final />
            </li>
          )
        const diamond = row.tone === 'check' && row.name === 'Check'
        return (
          <li
            key={index}
            data-flow-mark={row.tone}
            className={'bf-row' + (diamond ? ' bf-gate' : '')}
          >
            {diamond ? (
              <Source at={row.at} label={row.name} open={open} className="bf-diamond">
                <span />
              </Source>
            ) : (
              <Source at={row.at} label={row.name} open={open} className={'bf-node bf-' + row.tone}>
                <span className="bf-icon">
                  <KindIcon kind={row.tone} size={17} />
                </span>
                <span className="bf-copy">
                  <strong>{row.name}</strong>
                  {row.conditional && <small>only in some cases</small>}
                  {row.detail && <small>{row.detail}</small>}
                </span>
                {row.at && (
                  <span className="bf-src" aria-hidden>
                    {row.at.file.split('/').at(-1)}:{row.at.line}
                  </span>
                )}
              </Source>
            )}
            {row.side ? <Side row={row} open={open} kinds={kinds} /> : <span />}
          </li>
        )
      })}
    </ol>
  )
}

export function FlowGraph({ model, open }: { model: ReturnType<typeof businessFlow>; open: Open }) {
  const kinds: Kinds = new Map(model.changes.map((change) => [change.name, change.tone]))
  const foot = linesOf(model.foot)
  return (
    <div className="bf" data-flow-graph="">
      <div className="bf-changes">
        <b>Changes</b>
        {model.changes.length ? (
          model.changes.map((change, index) => <Chip key={index} row={change} open={undefined} />)
        ) : (
          <span className="bf-none">{model.unknowns ? 'Unknown' : 'Nothing'}</span>
        )}
      </div>
      <div className="bf-called">
        <Play aria-hidden size={13} fill="currentColor" /> Called
      </div>
      <Rows rows={model.rows} open={open} kinds={kinds} />
      {!!foot.length && (
        <section className="bf-footer">
          <b>If cancelled or out of retries</b>
          {foot.map((line, index) => (
            <Chain key={index} line={line} open={open} kinds={kinds} />
          ))}
        </section>
      )}
    </div>
  )
}
