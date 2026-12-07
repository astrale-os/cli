import type { FlowPlace } from '@shared/contracts/schema'
import type { ReactNode } from 'react'

import {
  ArrowDownToLine,
  ArrowUpRight,
  Check,
  CircleHelp,
  Code2,
  Diamond,
  Eye,
  GitFork,
  KeyRound,
  Pencil,
  Play,
  Repeat2,
  ShieldAlert,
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
  permission: KeyRound,
  file: ArrowDownToLine,
  sys: Code2,
  fn: GitFork,
  unknown: CircleHelp,
  check: Diamond,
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
function Source({ row, open, children }: { row: Row; open: Open; children: ReactNode }) {
  const title = row.at && placeTitle(row.at)
  return row.at && open ? (
    <button
      type="button"
      className="bf-source"
      title={title}
      aria-label={row.name}
      onClick={() => open(row.at!)}
    >
      {children}
    </button>
  ) : (
    <span className="bf-source" title={title}>
      {children}
    </span>
  )
}
function Rows({ rows, open }: { rows: Row[]; open: Open }) {
  return (
    <ol className="bf-list">
      {rows.map((row, index) => {
        const gate = row.tone === 'check'
        return (
          <li
            key={index}
            data-flow-mark={row.tone}
            className={'bf-row' + (row.side ? ' bf-fork' : '')}
          >
            <div
              className={
                'bf-node bf-' + row.tone + (gate && row.name === 'Check' ? ' bf-diamond' : '')
              }
            >
              <Source row={row} open={open}>
                <span className="bf-icon">
                  <KindIcon kind={row.tone} />
                </span>
                {(!gate || row.name !== 'Check') && (
                  <span className="bf-copy">
                    <strong>{row.name}</strong>
                    {row.conditional && <small>only in some cases</small>}
                    {row.detail && <small>{row.detail}</small>}
                  </span>
                )}
              </Source>
              {row.tone === 'half' && (
                <div className="bf-changed">
                  <b>
                    <ShieldAlert size={14} aria-hidden /> Half done
                  </b>
                  {!!row.changed?.length && (
                    <span>⚠ already changed · {row.changed.join(', ')}</span>
                  )}
                  {!!row.possible?.length && (
                    <span>⚠ may already have changed · {row.possible.join(', ')}</span>
                  )}
                </div>
              )}
            </div>
            {row.side && (
              <div className="bf-side">
                <span className="bf-arm" aria-hidden="true">
                  {row.arm && <small>{row.arm}</small>}→
                </span>
                <Rows rows={row.side} open={open} />
              </div>
            )}
            {row.children && (
              <div className="bf-group">
                <Rows rows={row.children} open={open} />
              </div>
            )}
          </li>
        )
      })}
    </ol>
  )
}

export function FlowGraph({ model, open }: { model: ReturnType<typeof businessFlow>; open: Open }) {
  return (
    <div className="bf" data-flow-graph="">
      <div className="bf-changes">
        <b>Changes</b>
        {model.changes.length ? (
          model.changes.map((r, i) => (
            <span className={'bf-pill bf-' + r.tone} key={i}>
              <KindIcon kind={r.tone} />
              {r.name}
            </span>
          ))
        ) : (
          <span>{model.unknowns ? 'Unknown' : 'None declared'}</span>
        )}
      </div>
      <div className="bf-called">
        <Play aria-hidden size={14} /> Called
      </div>
      <Rows rows={model.rows} open={open} />
      {!!model.foot.length && (
        <section className="bf-footer">
          <b>If cancelled or out of retries</b>
          <Rows rows={model.foot} open={open} />
        </section>
      )}
    </div>
  )
}
