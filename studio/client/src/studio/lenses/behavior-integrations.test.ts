import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { describe, expect, test } from 'bun:test'

import { behaviorBundle } from './__tests__/behavior-fixture'
import { projectBehavior } from './behavior'

/** The fixture with `machines` backed by a Provider its runtime declares; `routes` by none. */
function providedBundle(): StudioSchemaBundle {
  const bundle = behaviorBundle()
  const machines = bundle.overlay.integrations.find((each) => each.key === 'machines')!
  machines.provider = { id: 'local-vm', name: 'Local VMs' }
  return bundle
}

describe('Behavior draws each Integration called as its contract and what backs it', () => {
  const scene = projectBehavior(providedBundle(), {})
  const card = (id: string) => scene.nodes.find((node) => node.id === id)!

  test('one band of Integrations; each card its contract, its declared Provider a badge', () => {
    expect(scene.bands?.[0]?.label).toBe('Integrations')
    const machines = card('integration.machines')
    expect(machines.label).toBe('Machines')
    expect(machines.badges?.[0]).toMatchObject({ label: 'Local VMs', tone: 'muted' })
    expect(machines.badges?.[0]?.outline).toBeUndefined()
    // none declared: said, outlined, never guessed from the key
    expect(card('integration.routes').badges?.[0]).toMatchObject({
      label: 'provider unknown',
      outline: true,
    })
    const index = scene.index?.entries.filter((entry) => entry.id.startsWith('integration.'))
    expect(index?.map((entry) => [entry.label, entry.sublabel])).toEqual([
      ['Machines', 'Local VMs'],
      ['Routes', 'provider unknown'],
    ])
  })

  test('its operations are its rows, each with one mark at most of what another attempt may do', () => {
    const rows = card('integration.machines').rows!
    expect(
      rows.map((row) => [row.label, row.signs?.map((sign) => sign.glyph ?? sign.text)]),
    ).toEqual([
      ['create', ['repeats']],
      ['status', undefined],
    ])
    // operations its declaration could not give: those its callers name, their retry unknown
    expect(
      card('integration.routes').rows!.map((row) => [row.label, row.signs?.[0]?.text]),
    ).toEqual([['publish', '?']])
  })

  test('a function’s plug says each call as the contract, the operation, the Provider', () => {
    const create = scene.nodes.find((node) => node.id === 'function.Host.create')!
    const plug = create.signs?.find((sign) => sign.glyph === 'integration')
    expect(plug?.title).toBe(
      'calls Machines · create · Local VMs, Machines · status · Local VMs; another attempt may repeat Machines · create',
    )
  })
})

describe('Behavior counts the keys each Integration’s Provider needs of every Environment', () => {
  const badges = (bundle: StudioSchemaBundle, key: string) =>
    projectBehavior(bundle, {}).nodes.find((node) => node.id === `integration.${key}`)!.badges ?? []
  const keys = (bundle: StudioSchemaBundle, key: string) =>
    badges(bundle, key).find((badge) => badge.glyph === 'environment')

  test('a count with the key glyph, the names read on hover; none where it needs none', () => {
    const bundle = providedBundle()
    bundle.overlay.environment = {
      status: 'declared',
      names: [
        { name: 'MACHINES_TOKEN', kind: 'secret', required: true, integration: 'machines' },
        {
          name: 'MACHINES_URL',
          kind: 'variable',
          required: false,
          default: 'https://vm.example',
          integration: 'machines',
        },
        { name: 'SUPPORT_EMAIL', kind: 'variable', required: true },
      ],
    }
    expect(keys(bundle, 'machines')).toMatchObject({
      label: '2 keys',
      tone: 'muted',
      title:
        'MACHINES_TOKEN · secret, required\nMACHINES_URL · variable, default https://vm.example',
    })
    expect(keys(bundle, 'machines')?.outline).toBeUndefined()
    // the Domain's own name is no Integration's
    expect(keys(bundle, 'routes')).toBeUndefined()
  })

  test('not declared, or unknown, quietly and outlined; nothing where it was not read', () => {
    const bundle = providedBundle()
    bundle.overlay.environment = { status: 'undeclared' }
    expect(keys(bundle, 'machines')).toMatchObject({ label: 'not declared', outline: true })
    bundle.overlay.environment = { status: 'unknown', reason: 'Its deployment did not answer.' }
    expect(keys(bundle, 'machines')).toMatchObject({
      label: 'unknown',
      outline: true,
      title: 'Its deployment did not answer.',
    })
    delete bundle.overlay.environment
    expect(keys(bundle, 'machines')).toBeUndefined()
  })
})
