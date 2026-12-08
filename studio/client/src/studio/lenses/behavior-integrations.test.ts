import type { IntegrationProviderLink, StudioSchemaBundle } from '@shared/contracts/schema'

import { describe, expect, test } from 'bun:test'

import { behaviorBundle } from './__tests__/behavior-fixture'
import { projectBehavior } from './behavior'

/** A Provider as the runtime's reading declares it, in `src/providers.ts`. */
const provider = (id: string, name: string, more: Partial<IntegrationProviderLink> = {}) => ({
  id,
  name,
  file: 'src/providers.ts',
  line: 1,
  ...more,
})

/** The fixture with `machines` backed by a Provider its runtime declares; `routes` by none. */
function providedBundle(): StudioSchemaBundle {
  const bundle = behaviorBundle()
  integrationOf(bundle, 'machines').providers = [provider('local-vm', 'Local VMs')]
  return bundle
}

const integrationOf = (bundle: StudioSchemaBundle, key: string) =>
  bundle.overlay.integrations.find((each) => each.key === key)!

describe('Behavior draws each Integration called led by its Provider, its contract under it', () => {
  const scene = projectBehavior(providedBundle(), {})
  const card = (id: string) => scene.nodes.find((node) => node.id === id)!
  const integrationEntries = (bundle: StudioSchemaBundle) =>
    projectBehavior(bundle, {})
      .index?.entries.filter((entry) => entry.id.startsWith('integration.'))
      .map((entry) => [entry.label, entry.sublabel])

  test('they stand by Provider, those one Provider backs apart by their contracts', () => {
    const shared = providedBundle()
    integrationOf(shared, 'routes').providers = [provider('local-vm', 'Local VMs')]
    expect(integrationEntries(shared)).toEqual([
      ['Local VMs', 'Machines'],
      ['Local VMs', 'Routes'],
    ])
    // by Provider, not by key: Cloudflare's `routes` before Local VMs' `machines`
    const apart = providedBundle()
    integrationOf(apart, 'routes').providers = [provider('cloudflare', 'Cloudflare')]
    expect(integrationEntries(apart)).toEqual([
      ['Cloudflare', 'Routes'],
      ['Local VMs', 'Machines'],
    ])
  })

  test('one the runtime picks among several: their marks, the one deployed said first on hover', () => {
    const picked = providedBundle()
    integrationOf(picked, 'routes').providers = [
      provider('cloudflare', 'Cloudflare', { icon: '<svg/>' }),
      provider('fastly', 'Fastly', { doc: 'The edge.', active: true }),
    ]
    const routes = projectBehavior(picked, {}).nodes.find(
      (node) => node.id === 'integration.routes',
    )!
    // what a mark draws, nothing more: no declaration, no doc
    expect(routes.icon).toEqual({
      providers: [
        { name: 'Cloudflare', icon: '<svg/>' },
        { name: 'Fastly', active: true },
      ],
    })
    expect(routes.hint).toBe('Fastly, as deployed. The runtime may pick Cloudflare instead')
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
