import type { IrTrigger } from '@shared/contracts/schema'

import { triggersOf } from '@shared/contracts/schema'
import { describe, expect, test } from 'bun:test'

import { parseTriggerTarget, triggerTargetOf, triggersMark, triggerWords } from './triggers'

const daily: IrTrigger = {
  kind: 'schedule',
  name: 'default',
  calendar: { minute: [0], hour: [9] },
  timezone: 'Europe/Paris',
}
const odd: IrTrigger = {
  kind: 'schedule',
  name: 'odd',
  calendar: { minute: [0, 7, 14, 21, 28, 35, 42, 49, 56] },
  timezone: 'UTC',
}

describe('a trigger’s selection id', () => {
  test('names the callable it starts and its own name, and reads back', () => {
    for (const [key, name] of [
      ['sweep', 'default'],
      ['Invoice.remind', 'nightly'],
    ] as const) {
      const id = triggerTargetOf(key, name)
      expect(id).toBe(`trigger.${key}:${name}`)
      expect(parseTriggerTarget(id)).toEqual({ key, name })
    }
  })

  test('another id, or one missing its callable or name, names no trigger', () => {
    for (const id of ['function.sweep', 'trigger.sweep', 'trigger.:default', 'trigger.sweep:']) {
      expect(parseTriggerTarget(id)).toBeUndefined()
    }
  })
})

describe('a trigger said', () => {
  test('in a few words, with its cron text and zone for hover', () => {
    expect(triggerWords(daily)).toEqual({
      sentence: 'Every day at 09:00',
      cron: '0 9 * * *',
      timezone: 'Europe/Paris',
    })
  })

  test('a callable nothing starts wears no mark', () => {
    expect(triggersMark([])).toBeUndefined()
  })

  test('a callable its triggers start wears a solid clock, each trigger on its own line', () => {
    expect(triggersMark([daily, odd])).toEqual({
      glyph: 'schedule',
      solid: true,
      // where no sentence covers the calendar, its cron text is not said twice
      title: 'Every day at 09:00 · 0 9 * * * · Europe/Paris\n*/7 * * * * · UTC',
    })
  })
})

describe('the triggers of a Schema', () => {
  test('lists each callable’s, its Methods as `Class.method`, in key order', () => {
    const callable = (triggers?: IrTrigger[]) => ({
      name: 'x',
      input: { type: 'object' },
      output: { mode: 'value' as const, schema: { type: 'null' } },
      ...(triggers ? { triggers } : {}),
    })
    const listed = triggersOf({
      functions: { sweep: callable([daily]), quiet: callable() },
      classes: {
        Invoice: { methods: { remind: callable([daily, odd]), settle: callable() } },
      } as never,
    })
    expect(listed.map(({ key, trigger }) => `${key}:${trigger.name}`)).toEqual([
      'Invoice.remind:default',
      'Invoice.remind:odd',
      'sweep:default',
    ])
  })
})
