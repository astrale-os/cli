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

describe('Behavior draws each Integration called led by its Provider, its contract under it', () => {
  const scene = projectBehavior(providedBundle(), {})
  const card = (id: string) => scene.nodes.find((node) => node.id === id)!
  const integrationEntries = (bundle: StudioSchemaBundle) =>
    projectBehavior(bundle, {})
      .index?.entries.filter((entry) => entry.id.startsWith('integration.'))
      .map((entry) => [entry.label, entry.sublabel])

  test('one band of Integrations; each card its Provider, marked by it, its contract under it', () => {
    expect(scene.bands?.[0]?.label).toBe('Integrations')
    const machines = card('integration.machines')
    expect([machines.label, machines.subtitle]).toEqual(['Local VMs', 'Machines'])
    expect(machines.icon).toEqual({ provider: { name: 'Local VMs' } })
    // what backs it is its name: no badge says it again
    expect(machines.badges?.some((badge) => badge.label === 'Local VMs')).toBe(false)
    // none declared: its contract, and said unknown, never guessed from the key
    const routes = card('integration.routes')
    expect([routes.label, routes.subtitle]).toEqual(['Routes', 'provider unknown'])
    expect(routes.icon).toEqual({ provider: {} })
    expect(routes.hint).toBe('The runtime declares no Provider for it')
    expect(integrationEntries(providedBundle())).toEqual([
      ['Local VMs', 'Machines'],
      ['Routes', 'provider unknown'],
    ])
  })

  test('what a Provider calls is said unread, on its card: never as nothing', () => {
    // a Provider may call functions as its caller, another Domain's too: the reading names it only
    const machines = card('integration.machines')
    expect(machines.badges?.find((badge) => badge.label === 'calls: can’t tell')).toMatchObject({
      tone: 'muted',
      title: expect.stringContaining('What its Provider calls is not read'),
    })
    // none known: its card already says so, and nothing more
    const routes = card('integration.routes')
    expect(routes.badges?.some((badge) => badge.label === 'calls: can’t tell')).toBe(false)
  })

  test('they stand by Provider, those one Provider backs apart by their contracts', () => {
    const shared = providedBundle()
    shared.overlay.integrations.find((each) => each.key === 'routes')!.provider = {
      id: 'local-vm',
      name: 'Local VMs',
    }
    expect(integrationEntries(shared)).toEqual([
      ['Local VMs', 'Machines'],
      ['Local VMs', 'Routes'],
    ])
    // by Provider, not by key: Cloudflare's `routes` before Local VMs' `machines`
    const apart = providedBundle()
    apart.overlay.integrations.find((each) => each.key === 'routes')!.provider = {
      name: 'Cloudflare',
    }
    expect(integrationEntries(apart)).toEqual([
      ['Cloudflare', 'Routes'],
      ['Local VMs', 'Machines'],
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

  test('a function’s plug says each call as the Provider, the operation, the contract', () => {
    const create = scene.nodes.find((node) => node.id === 'function.Host.create')!
    const plug = create.signs?.find((sign) => sign.glyph === 'integration')
    expect(plug?.title).toBe(
      'calls Local VMs · create · Machines, Local VMs · status · Machines; another attempt may repeat Local VMs · create',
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
