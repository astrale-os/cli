import type { CSSProperties } from 'react'

/**
 * A Provider's mark, wherever an Integration is named (its card, its Index row, its page, a call
 * to it). Nothing a Domain declares or deploys carries a Provider's logo, so its mark is a tile of
 * its initials (`monogram`), solid in the page's ink, its corners rounded as an application's
 * are; one letter where the tile is too small for two to read. Where no Provider is known, a quiet
 * dashed filler wearing the Integration's plug: a name always stands beside a mark of one size.
 */
import { Plug } from 'lucide-react'

import { cn } from '@/lib/utils'

import { monogram } from './schema/integrations'

/** The least side, in pixels, at which two initials still read. */
const TWO_LETTERS = 18

export function ProviderMark({
  name,
  size,
  className,
  style,
}: {
  /** the Provider's name; none where it is not known */
  name?: string
  /** its side, in pixels */
  size: number
  className?: string
  style?: CSSProperties
}) {
  const box = { width: size, height: size, ...style }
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
