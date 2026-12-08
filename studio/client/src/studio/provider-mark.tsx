/**
 * A Provider's mark, wherever an Integration is named (its card, its Index row, its page, a call
 * to it): the icon its Provider declares (`./provider-icon`), drawn as an image at the mark's
 * size, in its own colours or in the page's ink. A Provider without one is marked by a tile of its
 * initials (`monogram`), solid in the page's ink, its corners rounded as an application's are; one
 * letter where the tile is too small for two to read. Where no Provider is known, a quiet dashed
 * filler wearing the Integration's plug: a name always stands beside a mark of one size.
 *
 * An Integration the runtime may run on several Providers is marked by two of theirs, stacked
 * corner to corner in that one size (`ProviderMarks`).
 */
import { Plug } from 'lucide-react'
import { useMemo, type CSSProperties } from 'react'

import { cn } from '@/lib/utils'

import type { MarkedProvider } from './scene/types'

import { providerIconOf } from './provider-icon'
import { monogram } from './schema/integrations'

/** The least side, in pixels, at which two initials still read. */
const TWO_LETTERS = 18

export function ProviderMark({
  name,
  icon,
  size,
  className,
  style,
}: {
  /** the Provider's name; none where it is not known */
  name?: string
  /** the icon the Provider declares, as its behavior data or its sources carry it */
  icon?: string
  /** its side, in pixels */
  size: number
  className?: string
  style?: CSSProperties
}) {
  const box = { width: size, height: size, ...style }
  const drawn = useMemo(() => providerIconOf(icon), [icon])
  if (drawn?.ink) {
    const mask = `url("${drawn.src}") center / contain no-repeat`
    return (
      <span
        aria-hidden
        data-provider-mark="icon"
        data-provider-icon="ink"
        style={{ ...box, mask, WebkitMask: mask }}
        className={cn('inline-block shrink-0 bg-foreground', className)}
      />
    )
  }
  if (drawn)
    return (
      <img
        src={drawn.src}
        alt=""
        aria-hidden
        draggable={false}
        data-provider-mark="icon"
        data-provider-icon="own"
        style={box}
        className={cn('inline-block shrink-0 object-contain select-none', className)}
      />
    )
  const initials = name === undefined ? '' : monogram(name)
  if (initials === '')
    return (
      <span
        aria-hidden
        data-provider-mark="unknown"
        style={box}
        className={cn(
          'inline-grid shrink-0 place-items-center rounded-[24%] border border-dashed border-muted-foreground/45 bg-muted/60 text-muted-foreground/70',
          className,
        )}
      >
        <Plug className="h-[58%] w-[58%]" />
      </span>
    )
  const letters = size >= TWO_LETTERS ? initials : initials.slice(0, 1)
  return (
    <span
      aria-hidden
      data-provider-mark={letters}
      style={{ ...box, fontSize: size * (letters.length > 1 ? 0.4 : 0.54) }}
      className={cn(
        'inline-grid shrink-0 place-items-center rounded-[24%] bg-foreground font-semibold leading-none tracking-[-0.02em] text-background select-none',
        className,
      )}
    >
      {letters}
    </span>
  )
}

/** Of several, the share of the mark's side each stacked tile takes. */
const STACKED = 0.72

/**
 * The mark of what an Integration runs on, at one mark's `size`: the filler where no Provider is
 * known, its Provider's own where it has one. Where it may run on several, two of their marks
 * stacked corner to corner: ahead, the one the deployed runtime binds, else the first; behind it,
 * another, quieter where one is known to be active. The tile behind is cut where the one ahead
 * stands, so the two stay apart on any ground.
 */
export function ProviderMarks({
  providers,
  size,
  className,
}: {
  /** every Provider it may run on; none where none is known */
  providers: readonly MarkedProvider[]
  size: number
  className?: string
}) {
  const ahead = providers.find((provider) => provider.active) ?? providers[0]
  const behind = providers.find((provider) => provider !== ahead)
  if (ahead === undefined) return <ProviderMark size={size} className={className} />
  if (behind === undefined)
    return <ProviderMark name={ahead.name} icon={ahead.icon} size={size} className={className} />
  const tile = Math.round(size * STACKED)
  const cut = cutBehind(tile, size - tile)
  return (
    <span
      aria-hidden
      data-provider-marks={providers.length}
      style={{ width: size, height: size }}
      className={cn('relative inline-block shrink-0', className)}
    >
      <span
        data-provider-behind=""
        style={{ mask: cut, WebkitMask: cut }}
        className={cn('absolute top-0 left-0 flex', ahead.active && 'opacity-45')}
      >
        <ProviderMark name={behind.name} icon={behind.icon} size={tile} />
      </span>
      <span
        data-provider-ahead={ahead.name}
        {...(ahead.active ? { 'data-provider-active': '' } : {})}
        className="absolute right-0 bottom-0 flex"
      >
        <ProviderMark name={ahead.name} icon={ahead.icon} size={tile} />
      </span>
    </span>
  )
}

/**
 * The mask of the tile behind, of side `tile`, the one ahead standing `offset` down and right of
 * it: all of it but the corner the one ahead covers, and a hair around it, rounded as a tile is.
 */
function cutBehind(tile: number, offset: number): string {
  const gap = Math.max(1, Math.round(tile * 0.08))
  const at = offset - gap
  const round = tile * 0.24 + gap
  const path = `M0 0H${tile}V${tile}H0Z M${at + round} ${at}H${tile + 1}V${tile + 1}H${at}V${at + round}A${round} ${round} 0 0 1 ${at + round} ${at}Z`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${tile} ${tile}"><path fill-rule="evenodd" d="${path}"/></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 0 0 / 100% 100% no-repeat`
}
