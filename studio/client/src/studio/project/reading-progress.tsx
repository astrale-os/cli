/**
 * How far the Studio is in reading the Project's Domains, over the map while it reads them: a thin
 * bar along the canvas's top edge, and words in the middle of its top band, how many of how many
 * with the time left once the server can tell it. Both are gone once the last Domain has landed.
 */

import { Progress } from '@astrale-os/ui/progress'

import { type HeardProgress, timeLeftWords, useIndexProgress, useNow } from '@/lib/index-progress'

const under = (progress: HeardProgress | null): progress is HeardProgress =>
  progress !== null && progress.total > 0

/** The bar, along the top edge of the element it is placed in. */
export function ReadingBar() {
  const progress = useIndexProgress()
  if (!under(progress)) return null
  return (
    <Progress
      value={progress.done}
      max={progress.total}
      data-testid="reading-progress"
      aria-label="Reading the Project's Domains"
      getAriaValueText={() => `${progress.done} of ${progress.total} Domains`}
      className="pointer-events-none absolute inset-x-0 top-0 z-10 block [&_[data-slot=progress-track]]:h-0.5 [&_[data-slot=progress-track]]:rounded-none [&_[data-slot=progress-track]]:bg-transparent"
    />
  )
}

/** The words, for the canvas's top band (`SceneCanvas`'s `notice`). */
export function ReadingWords() {
  const progress = useIndexProgress()
  const now = useNow(progress?.remainingMs !== undefined)
  if (!under(progress)) return null
  const left = timeLeftWords(progress, now)
  return (
    <div
      data-testid="reading-words"
      className="flex h-[30px] items-center gap-2 whitespace-nowrap rounded-lg border bg-card px-2.5 text-meta text-muted-foreground shadow-sm"
    >
      <span>Reading Domains</span>
      <span className="tabular-nums text-foreground">
        {progress.done} of {progress.total}
      </span>
      {left !== undefined && <span className="tabular-nums">· {left}</span>}
    </div>
  )
}
