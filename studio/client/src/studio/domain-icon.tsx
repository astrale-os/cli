/**
 * A Domain's icon, wherever the Domain is named: the one its Schema declares (`defineSchema`'s
 * `icon`, drawn per size), else a quiet filler in its place, so a name always stands beside a
 * mark of the same size.
 *
 * The icon is a Domain's own artwork, in its own colours, gradients included. It is drawn as an
 * image, never injected as markup: an SVG read as an image runs nothing and loads nothing.
 */

import { KERNEL_ORIGIN } from '@shared/contracts/workspace'
import { domainIconOf } from '@shared/schema/domain-icon'
import { useQuery } from '@tanstack/react-query'
import { Blocks, Hexagon } from 'lucide-react'
import { useMemo } from 'react'

import { bundleQueryOptions, projectQueryOptions } from '@/lib/domain-queries'
import { useDomainSource } from '@/lib/hooks'
import { cn } from '@/lib/utils'

export { domainIconOf }

/**
 * The icon of the Domain `domainId`: its compiled Schema's once read, else the one the Project read
 * found in its sources, which the Studio reads on opening. Read from what the Studio already holds,
 * never asked for. None for a Domain read nowhere yet, or one that declares none.
 */
export function useDomainIcon(domainId: string | undefined): string | undefined {
  const source = useDomainSource()
  const { data } = useQuery({ ...bundleQueryOptions(domainId ?? '', source), enabled: false })
  const { data: read } = useQuery({ ...projectQueryOptions, enabled: false })
  return useMemo(() => {
    if (!domainId) return undefined
    const local = read?.domains.find((entry) => entry.domainId === domainId)?.local
    const found =
      local?.state === 'known' || local?.state === 'stale' ? local.value.icon : undefined
    return domainIconOf(data) ?? found
  }, [data, domainId, read])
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
