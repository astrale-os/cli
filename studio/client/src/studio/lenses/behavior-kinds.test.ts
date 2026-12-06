import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { describe, expect, test } from 'bun:test'

import { behaviorOf } from '../inspector/behavior'
import { targetOf } from '../inspector/target'
import { behaviorBundle, publishedBehaviorBundle } from './__tests__/behavior-fixture'
import { projectBehavior } from './behavior'

/** The words a function's marks say, on its node and on its Index entry. */
const marks = (bundle: StudioSchemaBundle, key: string) => {
  const scene = projectBehavior(bundle, {})
  return [scene.nodes, scene.index!.entries].map((listed) => {
    const drawn = listed.find((each) => each.id === `function.${key}`)!
    return [drawn.icon?.title, drawn.nameMark?.title]
  })
}
const both = (kind: string | undefined, schedule?: string) => [
  [kind, schedule],
  [kind, schedule],
]

describe('a function wears its kind, on the canvas and in the Index', () => {
  test('an Action and a Workflow by their handlers, neither where no handler tells', () => {
    const bundle = behaviorBundle()
    expect(marks(bundle, 'Host.create')).toEqual(both('Action'))
    expect(marks(bundle, 'Host.retire')).toEqual(both('Workflow'))
    // an abstract Method: each Class that implements it decides, so it wears no mark
    expect(marks(bundle, 'Fleet.plan')).toEqual(both(undefined))
  })

  test('with no handler source, a durable contract alone is a Workflow’s', () => {
    const bundle = publishedBehaviorBundle()
    bundle.ir!.classes.Host!.methods.retire!.durable = true
    expect(marks(bundle, 'Host.retire')).toEqual(both('Workflow'))
    expect(marks(bundle, 'Host.create')).toEqual(both(undefined))
    // its page says the same, and the Class’s lists it by the same icon
    expect(behaviorOf(bundle, targetOf(bundle, 'function.Host.retire'))).toMatchObject({
      runsAs: 'workflow',
    })
    const host = behaviorOf(bundle, targetOf(bundle, 'class.Host'))
    expect(
      host?.kind === 'class' && host.methods.map((method) => [method.name, method.fn.kind]),
    ).toContainEqual(['retire', 'workflow'])
  })

  test('a clock where a schedule starts it, whatever its kind, each schedule said on hover', () => {
    const bundle = behaviorBundle()
    bundle.ir!.functions.provision!.triggers = [
      { kind: 'schedule', name: 'default', calendar: { minute: [0], hour: [9] }, timezone: 'UTC' },
      { kind: 'schedule', name: 'odd', calendar: { minute: [0], hour: [9, 18] }, timezone: 'UTC' },
    ]
    expect(marks(bundle, 'provision')).toEqual(
      both(
        'Action',
        'Every day at 09:00 · 0 9 * * * · UTC\nEvery day at 09:00 and 18:00 · 0 9,18 * * * · UTC',
      ),
    )
    expect(behaviorOf(bundle, targetOf(bundle, 'function.provision'))).toMatchObject({
      triggers: [
        {
          target: 'trigger.provision:default',
          kind: 'schedule',
          sentence: 'Every day at 09:00',
          cron: '0 9 * * *',
          timezone: 'UTC',
        },
        { target: 'trigger.provision:odd', sentence: 'Every day at 09:00 and 18:00' },
      ],
    })
  })
})
