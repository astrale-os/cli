/**
 * A Domain's icon, wherever the Domain is named: the one its Schema declares (`defineSchema`'s
 * `icon`, drawn per size), else a quiet filler in its place, so a name always stands beside a
 * mark of the same size.
 *
 * The icon is a Domain's own artwork, in its own colours, gradients included. It is drawn as an
 * image, never injected as markup: an SVG read as an image runs nothing and loads nothing.
 */

import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { KERNEL_ORIGIN } from '@shared/contracts/workspace'
import { useQuery } from '@tanstack/react-query'
import { Blocks, Hexagon } from 'lucide-react'
import { useMemo } from 'react'

import { bundleQueryOptions } from '@/lib/domain-queries'
import { cn } from '@/lib/utils'

interface DeclaredSchema {
  origin?: unknown
  icon?: unknown
}

/** The markup of one size of an icon, as a canonical Schema carries it. */
function sizeOf(icon: unknown, size: 'small' | 'medium' | 'large'): string | undefined {
  const drawn = (icon as Record<string, { svg?: unknown } | undefined> | undefined)?.[size]
  return typeof drawn?.svg === 'string' && drawn.svg.length > 0 ? drawn.svg : undefined
}

/**
 * The icon the Domain at `origin` declares, as SVG markup, read from the bundle's canonical
 * Schema or the Schemas it depends on; the bundle's own Domain when no origin is given. The
 * small drawing, made to be read at the size of a line of text; a larger one where it is all a
 * Schema draws.
 */
export function domainIconOf(
  bundle: StudioSchemaBundle | undefined,
  origin: string | undefined = bundle?.ir?.domain,
): string | undefined {
  if (!bundle || origin === undefined) return undefined
  const schemas = [bundle.schemaRoot, ...(bundle.schemaClosure ?? [])] as (
    | DeclaredSchema
    | undefined
  )[]
  const declared = schemas.find((schema) => schema?.origin === origin)
  return (
    sizeOf(declared?.icon, 'small') ??
    sizeOf(declared?.icon, 'medium') ??
    sizeOf(declared?.icon, 'large')
  )
}

/**
 * The icon of the Domain `domainId`, once its Schema has been read: read from what the Studio
 * already holds, never asked for. None for a Domain not read yet, or one that declares none.
 */
export function useDomainIcon(domainId: string | undefined): string | undefined {
  const { data } = useQuery({ ...bundleQueryOptions(domainId ?? ''), enabled: false })
  return useMemo(() => (domainId ? domainIconOf(data) : undefined), [data, domainId])
}

/** An icon's markup as an image address. */
const imageOf = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`

/**
 * A Domain's icon at the size of its text (unless `className` sizes it): its own artwork, its
 * corners rounded as an application's are; with none, a filler of the same size — the Kernel's
 * own mark for the Kernel.
 */
export function DomainIcon({
  svg,
  origin,
  className,
}: {
  svg?: string
  /** the Domain's origin: the Kernel, which declares no icon, is drawn as itself */
  origin?: string
  className?: string
}) {
  const src = useMemo(() => (svg ? imageOf(svg) : undefined), [svg])
  const box = cn('inline-block h-[1.15em] w-[1.15em] shrink-0 rounded-[24%]', className)
  if (src)
    return (
      <img
        src={src}
        alt=""
        aria-hidden
        draggable={false}
        data-domain-icon="declared"
        className={cn(box, 'object-cover')}
      />
    )
  if (origin === KERNEL_ORIGIN)
    return (
      <span
        aria-hidden
        data-domain-icon="kernel"
        className={cn(box, 'inline-grid place-items-center text-muted-foreground')}
      >
        <Hexagon className="h-[86%] w-[86%]" strokeWidth={2.2} />
      </span>
    )
  return (
    <span
      aria-hidden
      data-domain-icon="none"
      className={cn(
        box,
        'inline-grid place-items-center border border-dashed border-muted-foreground/45 bg-muted/60 text-muted-foreground/70',
      )}
    >
      <Blocks className="h-[62%] w-[62%]" />
    </span>
  )
}
