/**
 * The Data level's marks. Wherever the Schema has a mark the Data level wears it: a Class its
 * icon in its module's hue (`ClassName`), a section what it lists (`SECTION_MARKS`). What the
 * Schema has no mark for is the data's own, and has its one home here: a verdict's outcome, a
 * glyph in a tone of `canvas/tones.ts` — the one the Schema gives what holds (`success`), what is
 * refused (`delete`, as a restricting end refuses a deletion) and what cannot be told
 * (`warning`).
 */

import type { CSSProperties } from 'react'

import { Ban, Boxes, Check, CircleQuestionMark, type LucideIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

import type { SectionMark } from '../inspector/marks'
import type { ClassLink } from '../inspector/structure'
import type { SceneTone } from '../scene/types'
import type { DataClass, DataEdge } from './model'

import { TONE_COLOR } from '../canvas/tones'
import { originShort } from '../project/words'

interface Mark {
  readonly glyph: LucideIcon
  readonly tone: SceneTone
  /** what it says, read by a screen reader before the sentence it marks */
  readonly word: string
}

/** A verdict's outcome: allowed, refused, or the rules can't tell. */
export const OUTCOME_MARKS: Record<'allowed' | 'refused' | 'unknown', Mark> = {
  allowed: { glyph: Check, tone: 'success', word: 'Allowed' },
  refused: { glyph: Ban, tone: 'delete', word: 'Refused' },
  unknown: { glyph: CircleQuestionMark, tone: 'warning', word: 'Can’t tell' },
}

/** A Class's Nodes, as a section lists them: their cards' glyph in the Class hue. */
export const NODES_SECTION = { glyph: Boxes, tone: 'node' } as const satisfies SectionMark

/** A mark's glyph in its tone, its word for a screen reader; `title` read on hover. */
export function DataMark({
  mark,
  className,
  title,
  ...rest
}: {
  mark: Mark
  className?: string
  title?: string
} & Record<`data-${string}`, string | undefined>) {
  const Glyph = mark.glyph
  return (
    <span
      role="img"
      aria-label={mark.word}
      title={title ?? mark.word}
      className={cn('inline-flex shrink-0', className)}
      style={{ color: TONE_COLOR[mark.tone] } as CSSProperties}
      {...rest}
    >
      <Glyph aria-hidden className="h-full w-full" />
    </span>
  )
}

/** A Class of the data as the Schema's marks name it: its icon, its module's hue, its Domain. */
export function classLinkOf(cls: DataClass): ClassLink {
  return {
    target: cls.target,
    name: cls.name,
    ...(cls.local ? {} : { domain: originShort(cls.origin) }),
    open: cls.local,
    ...(cls.icon === undefined ? {} : { icon: cls.icon }),
    ...(cls.hue === undefined ? {} : { hue: cls.hue }),
  }
}

/** An Edge's relationship as the Schema's marks name it: the relationship's glyph and hue. */
export function relationshipLinkOf(edge: DataEdge): ClassLink {
  const key = edge.relationTarget.slice('class.'.length)
  const cut = key.indexOf(':class.')
  const local = cut < 0
  return {
    target: edge.relationTarget,
    name: edge.name,
    ...(local ? {} : { domain: originShort(key.slice(0, cut)) }),
    open: local,
    relationship: true,
  }
}
