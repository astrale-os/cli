import type { IrTrigger, StudioSchemaBundle } from '@shared/contracts/schema'

import { describe, expect, test } from 'bun:test'

import { targetOf } from '../inspector/target'
import { behaviorBundle } from './__tests__/behavior-fixture'
import { projectBehavior } from './behavior'

const schedule = (name: string, calendar: IrTrigger['calendar'], timezone = 'UTC'): IrTrigger => ({
  kind: 'schedule',
  name,
  calendar,
  timezone,
})

/** The fixture with `provision` run every 15 minutes and `Host.retire` nightly and on Mondays. */
function scheduledBundle(): StudioSchemaBundle {
  const bundle = behaviorBundle()
  const ir = bundle.ir!
  ir.functions.provision!.triggers = [schedule('default', { minute: [0, 15, 30, 45] })]
  ir.classes.Host!.methods.retire!.triggers = [
    schedule('nightly', { minute: [0], hour: [3] }),
    schedule('mondays', { minute: [30], hour: [8], weekday: [1] }, 'Europe/Paris'),
  ]
  return bundle
}

describe('Behavior draws what starts a function with no caller', () => {
  test('each trigger is a row of one Triggers box, its sentence and the function it starts', () => {
    const scene = projectBehavior(scheduledBundle(), {})
    expect(scene.groups[0]).toMatchObject({
      id: 'triggers',
      label: 'Triggers',
      members: 'rows',
      caption: '3 schedules',
    })
    const rows = scene.nodes.filter((node) => node.group === 'triggers')
    expect(rows.map((row) => [row.id, row.label, row.sublabel, row.hint]).sort()).toEqual(
      [
        ['trigger.provision:default', 'Every 15 min', '→ provision', '*/15 * * * * · UTC'],
        ['trigger.Host.retire:nightly', 'Every day at 03:00', '→ Host.retire', '0 3 * * * · UTC'],
        [
          'trigger.Host.retire:mondays',
          'Mondays at 08:30',
          '→ Host.retire',
          '30 8 * * 1 · Europe/Paris',
        ],
      ].sort(),
    )
    for (const row of rows) {
      expect(row).toMatchObject({ tone: 'trigger', icon: { glyph: 'schedule', title: 'Schedule' } })
    }
  })

  test('a line runs from each trigger to the function it starts, drawn at rest', () => {
    const scene = projectBehavior(scheduledBundle(), {})
    const starts = scene.links.filter((link) => link.kind === 'starts')
    expect(
      starts
        .map((link) => `${link.from.nodes} → ${link.to.nodes} ${link.directed} ${link.tone}`)
        .sort(),
    ).toEqual([
      'trigger.Host.retire:mondays → function.Host.retire true trigger',
      'trigger.Host.retire:nightly → function.Host.retire true trigger',
      'trigger.provision:default → function.provision true trigger',
    ])
  })

  test('the Index lists each trigger under Triggers, its cron text and zone on hover', () => {
    const entries = projectBehavior(scheduledBundle(), {}).index!.entries
    expect(entries.find((entry) => entry.id === 'trigger.Host.retire:mondays')).toMatchObject({
      group: 'triggers',
      label: 'Mondays at 08:30',
      sublabel: '→ Host.retire',
      title: '30 8 * * 1 · Europe/Paris',
    })
    // the cron text is read on intent, never at rest
    expect(
      entries.every((entry) => entry.detail === undefined || !entry.detail.includes('*')),
    ).toBe(true)
  })

  test('a Domain nothing starts draws no Triggers box', () => {
    const scene = projectBehavior(behaviorBundle(), {})
    expect(scene.groups.some((group) => group.id === 'triggers')).toBe(false)
    expect(scene.nodes.some((node) => node.kind === 'trigger')).toBe(false)
  })
})

describe('the Inspector reads a trigger by its selection id', () => {
  test('a function’s and a Method’s, each with the callable it starts', () => {
    const bundle = scheduledBundle()
    expect(targetOf(bundle, 'trigger.provision:default')).toMatchObject({
      kind: 'trigger',
      key: 'provision',
      trigger: { name: 'default', calendar: { minute: [0, 15, 30, 45] } },
    })
    expect(targetOf(bundle, 'trigger.Host.retire:mondays')).toMatchObject({
      kind: 'trigger',
      key: 'Host.retire',
      trigger: { name: 'mondays', timezone: 'Europe/Paris' },
    })
  })

  test('one its callable no longer declares is missing', () => {
    const bundle = scheduledBundle()
    for (const id of [
      'trigger.provision:nightly',
      'trigger.Host.create:default',
      'trigger.gone:default',
    ])
      expect(targetOf(bundle, id)).toEqual({ kind: 'missing', id })
  })
})
