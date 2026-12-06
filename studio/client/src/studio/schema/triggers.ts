/**
 * What starts a callable with no caller, as Studio says and draws it: one vocabulary for every
 * kind of trigger — its pictogram, its hue, its words and its selection id. A schedule is the only
 * kind the Kernel declares; an event will wear its own pictogram in the same places.
 */
import type { IrTrigger } from '@shared/contracts/schema'

import { cronOf, describeCalendar } from '@/lib/schedule'

import type { SceneEmblem, SceneGlyph } from '../scene/types'

/** The pictogram each kind wears, on its row, on the function it starts and in the Inspector. */
export const TRIGGER_GLYPH: Record<IrTrigger['kind'], SceneGlyph> = { schedule: 'schedule' }

/** Each kind, said as a word. */
export const TRIGGER_KIND_WORDS: Record<IrTrigger['kind'], string> = { schedule: 'Schedule' }

/** The hue of `--trigger` on the colour wheel: the box of a Domain's triggers wears it. */
export const TRIGGER_HUE = 334

const PREFIX = 'trigger.'

/** The selection id of the trigger `name` of the callable `key` (`fn`, `Class.method`). */
export function triggerTargetOf(key: string, name: string): string {
  return `${PREFIX}${key}:${name}`
}

/** The callable and the name a trigger's selection id says; none for another id. */
export function parseTriggerTarget(id: string): { key: string; name: string } | undefined {
  if (!id.startsWith(PREFIX)) return undefined
  const rest = id.slice(PREFIX.length)
  const colon = rest.lastIndexOf(':')
  return colon <= 0 || colon === rest.length - 1
    ? undefined
    : { key: rest.slice(0, colon), name: rest.slice(colon + 1) }
}

/** A trigger said: in a few words, and the cron text and zone read on intent. */
export interface TriggerWords {
  /** "Every day at 09:00"; its cron text where no sentence covers it */
  sentence: string
  cron: string
  timezone: string
}

export function triggerWords(trigger: IrTrigger): TriggerWords {
  return {
    sentence: describeCalendar(trigger.calendar),
    cron: cronOf(trigger.calendar),
    timezone: trigger.timezone,
  }
}

/** What a trigger says on hover, besides its sentence: its cron text and its zone. */
export function triggerHint(trigger: IrTrigger): string {
  const { cron, timezone } = triggerWords(trigger)
  return `${cron} · ${timezone}`
}

/**
 * The mark a callable its triggers start wears after its name: the first one's pictogram, solid in
 * the trigger hue; each trigger said on hover. None for a callable nothing starts.
 */
export function triggersMark(triggers: readonly IrTrigger[]): SceneEmblem | undefined {
  const first = triggers[0]
  if (first === undefined) return undefined
  return {
    glyph: TRIGGER_GLYPH[first.kind],
    title: triggers
      .map((trigger) => {
        const { sentence, cron, timezone } = triggerWords(trigger)
        return sentence === cron ? `${cron} · ${timezone}` : `${sentence} · ${cron} · ${timezone}`
      })
      .join('\n'),
    solid: true,
  }
}
