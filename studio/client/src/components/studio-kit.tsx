import { Check } from 'lucide-react'
import * as React from 'react'

import { cn } from '@/lib/utils'

/**
 * Studio kit — the shared building blocks every section is composed from.
 * One frame per section, one list idiom, one chip idiom. Tones name what a
 * thing IS in the schema grammar (node / edge / view / core / function), never
 * a raw colour, so a token change repaints the whole studio.
 */

// ── Group: a labelled block within a section ──
export function Group({
  label,
  hint,
  children,
}: {
  label?: string
  hint?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="mb-7">
      {label && (
        <div className="mb-2 flex items-baseline justify-between px-0.5">
          <h2 className="section-label">{label}</h2>
          {hint != null && <span className="text-label text-muted-foreground">{hint}</span>}
        </div>
      )}
      {children}
    </section>
  )
}

// ── Surface: the one card ──
export function Surface({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-lg border bg-card', className)} {...props} />
}

/**
 * Domain-authored prose, set apart from structural labels and values by its colour and place,
 * in the upright face: italics for body copy read as a placeholder.
 */
export function DescriptionText({ className, ...props }: React.ComponentPropsWithRef<'p'>) {
  return <p data-description="" className={className} {...props} />
}

// ── IconTile: a rounded square holding an icon, tinted by schema role ──
const TONES: Record<string, string> = {
  primary: 'bg-primary/10 text-primary',
  node: 'bg-schema-node/10 text-schema-node',
  edge: 'bg-schema-edge/12 text-schema-edge',
  view: 'bg-schema-view/10 text-schema-view',
  core: 'bg-schema-core/10 text-schema-core',
  fn: 'bg-schema-function/10 text-schema-function',
  muted: 'bg-muted text-muted-foreground',
}
const TILE_SIZES = {
  sm: 'h-6 w-6 [&_svg]:h-3.5 [&_svg]:w-3.5',
  md: 'h-8 w-8 [&_svg]:h-4 [&_svg]:w-4',
  lg: 'h-9 w-9 [&_svg]:h-[18px] [&_svg]:w-[18px]',
}
export function IconTile({
  children,
  tone = 'muted',
  size = 'md',
  className,
}: {
  children: React.ReactNode
  tone?: keyof typeof TONES | string
  size?: keyof typeof TILE_SIZES
  className?: string
}) {
  return (
    <div
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-md',
        TONES[tone] ?? tone,
        TILE_SIZES[size],
        className,
      )}
    >
      {children}
    </div>
  )
}

// ── Row: the one list item — leading icon + title/subtitle + trailing ──
export function Row({
  leading,
  title,
  subtitle,
  trailing,
  onClick,
  className,
}: {
  leading?: React.ReactNode
  title?: React.ReactNode
  subtitle?: React.ReactNode
  trailing?: React.ReactNode
  onClick?: () => void
  className?: string
}) {
  const Comp = onClick ? 'button' : 'div'
  return (
    <Comp
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors',
        onClick && 'cursor-pointer hover:bg-accent',
        className,
      )}
    >
      {leading}
      {(title || subtitle) && (
        <div className="min-w-0 flex-1">
          {title && <div className="truncate text-body font-medium">{title}</div>}
          {subtitle && (
            <div className="truncate text-label leading-snug text-muted-foreground">{subtitle}</div>
          )}
        </div>
      )}
      {trailing && <div className="flex shrink-0 items-center gap-1.5">{trailing}</div>}
    </Comp>
  )
}

// ── Chip: one pill ──
const CHIP: Record<string, string> = {
  default: 'bg-muted text-muted-foreground',
  primary: 'bg-primary/10 text-primary',
  success: 'bg-success/12 text-success',
  warning: 'bg-warning/14 text-warning',
  danger: 'bg-destructive/10 text-destructive',
  node: 'bg-schema-node/10 text-schema-node',
  edge: 'bg-schema-edge/12 text-schema-edge',
  fn: 'bg-schema-function/10 text-schema-function',
  outline: 'border border-border text-muted-foreground',
}
export function Chip({
  children,
  tone = 'default',
  className,
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & { tone?: keyof typeof CHIP }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-meta font-medium',
        CHIP[tone],
        className,
      )}
      {...props}
    >
      {children}
    </span>
  )
}

// ── MetaGrid: key/value technical detail ──
export function MetaGrid({ items }: { items: { label: string; value: React.ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-label">
      {items.map((it, i) => (
        <React.Fragment key={i}>
          <dt className="whitespace-nowrap text-muted-foreground">{it.label}</dt>
          <dd className="[overflow-wrap:anywhere] font-mono text-foreground/80">{it.value}</dd>
        </React.Fragment>
      ))}
    </dl>
  )
}

// ── EmptyState ──
export function EmptyState({
  icon,
  title,
  hint,
}: {
  icon?: React.ReactNode
  title: string
  hint?: string
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
      {icon && <div className="mb-2.5 text-muted-foreground [&_svg]:h-6 [&_svg]:w-6">{icon}</div>}
      <p className="text-body font-medium text-muted-foreground">{title}</p>
      {hint && <p className="mt-1 max-w-xs text-label text-muted-foreground">{hint}</p>}
    </div>
  )
}

// ── MenuChoice: one choice of a menu that holds one, its check at the end ──
export function MenuChoice({
  current,
  onPick,
  icon,
  label,
  trailing,
  title,
  ...data
}: {
  current: boolean
  onPick: () => void
  icon: React.ReactNode
  label: string
  trailing?: React.ReactNode
  title?: string
} & Record<`data-${string}`, string>) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={current}
      title={title}
      onClick={onPick}
      {...data}
      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-body transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
    >
      {icon}
      <span className="min-w-0 truncate font-medium">{label}</span>
      <span className="ml-auto flex shrink-0 items-center gap-1.5 text-label text-muted-foreground">
        {trailing}
        <Check className={cn('h-3.5 w-3.5 text-success', !current && 'invisible')} aria-hidden />
      </span>
    </button>
  )
}
