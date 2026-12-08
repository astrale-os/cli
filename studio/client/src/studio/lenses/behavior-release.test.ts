import type { ReleaseFacts } from '@shared/contracts/release'
import type { StudioSchemaBundle } from '@shared/contracts/schema'

import { describe, expect, test } from 'bun:test'

import { behaviorOf } from '../inspector/behavior'
import { targetOf } from '../inspector/target'
import { classRef, importClass, nodeClass } from '../schema/__tests__/fixture'
import { publishedBehaviorBundle, SHELL } from './__tests__/behavior-fixture'
import { projectBehavior } from './behavior'

/**
 * A Publication whose release binds `Host.assign` and `provision` to code, serves `Host.assign` at
 * an HTTP route, and asks to call a Method of the Shell and to read and traverse Fleets and the
 * Shell's Users.
 */
const RELEASE: ReleaseFacts = {
  implemented: ['Host.assign', 'provision'],
  views: [],
  roles: [],
  routes: [
    {
      name: 'assign-hook',
      method: 'POST',
      href: 'https://local.deployments.test/hooks/assign',
      callable: 'Host.assign',
    },
  ],
  scopes: [
    { kind: 'call', callable: `${SHELL}:class.Directory.lookup` },
    { kind: 'class', class: { origin: 'local.example.dev', name: 'Fleet' }, operations: ['read'] },
    { kind: 'class', class: { origin: SHELL, name: 'User' }, operations: ['read', 'traverse'] },
  ],
}

function released(release: ReleaseFacts | null = RELEASE): StudioSchemaBundle {
  const bundle = publishedBehaviorBundle()
  const directory = classRef(SHELL, 'Directory')
  importClass(
    bundle,
    directory,
    nodeClass('Directory', {
      origin: SHELL,
      ref: directory,
      methods: {
        lookup: {
          name: 'lookup',
          input: { type: 'object', properties: {} },
          output: { mode: 'value', schema: {} },
          static: true,
          abstract: false,
          executable: true,
        },
      },
    }),
  )
  if (release) bundle.release = release
  return bundle
}

const node = (bundle: StudioSchemaBundle, id: string) =>
  projectBehavior(bundle, {}).nodes.find((each) => each.id === id)

const signs = (bundle: StudioSchemaBundle, id: string) =>
  node(bundle, id)?.signs?.flatMap((sign) => (sign.shape === 'text' ? [sign.text] : [])) ?? []

const badges = (bundle: StudioSchemaBundle, id: string) =>
  node(bundle, id)?.badges?.map((badge) => badge.label) ?? []

describe('what a release binds, in the Behavior lens', () => {
  test('a function its release binds no code to is declared only; one it binds says nothing', () => {
    const bundle = released()
    const without = released(null)
    const added = (id: string) => signs(bundle, id).slice(signs(without, id).length)
    expect(added('function.Host.assign')).toEqual(['HTTP'])
    expect(added('function.provision')).toEqual([])
    expect(added('function.Host.retire')).toEqual(['declared only'])
    // an abstract Method is bound by each Class that implements it
    expect(added('function.Fleet.plan')).toEqual([])
    expect(node(bundle, 'function.Host.assign')?.signs?.at(-1)?.title).toBe('POST /hooks/assign')
  })

  test('without a release read, nothing is said in its place', () => {
    const bundle = released(null)
    for (const id of ['function.Host.retire', 'function.Host.assign'])
      expect(signs(bundle, id)).not.toContainEqual(expect.stringMatching(/declared only|HTTP/))
    const page = behaviorOf(bundle, targetOf(bundle, 'function.Host.retire'))
    expect(page?.kind === 'function' && page.bound).toBeUndefined()
  })

  test('the scopes it asks: a Method of another Domain it may call, Classes it may read', () => {
    const bundle = released()
    const lookup = node(bundle, `function.${SHELL}:class.Directory.lookup`)
    expect(lookup?.group).toBe(`domain.${SHELL}`)
    expect(signs(bundle, lookup!.id)).toEqual(['may call'])
    expect(badges(bundle, 'class.Fleet')).toContain('may read')
    expect(badges(bundle, `class.${SHELL}:class.User`)).toContain('may read · traverse')
    expect(badges(released(null), 'class.Fleet')).not.toContain('may read')
    const box = projectBehavior(bundle, {}).groups.find((group) => group.id === `domain.${SHELL}`)
    expect(box?.caption).toBe('Domain · 1 function')
  })
})

describe('what a release binds, in the Inspector', () => {
  test('a function says whether its release binds code to it, and the routes that call it', () => {
    const bundle = released()
    expect(behaviorOf(bundle, targetOf(bundle, 'function.Host.assign'))).toMatchObject({
      bound: true,
      routes: [{ method: 'POST', href: 'https://local.deployments.test/hooks/assign' }],
    })
    expect(behaviorOf(bundle, targetOf(bundle, 'function.Host.retire'))).toMatchObject({
      bound: false,
    })
    const plan = behaviorOf(bundle, targetOf(bundle, 'function.Fleet.plan'))
    expect(plan?.kind === 'function' && 'bound' in plan).toBe(false)
  })

  test('a Class says the scopes its Domain’s release asks on it', () => {
    const bundle = released()
    expect(behaviorOf(bundle, targetOf(bundle, 'class.Fleet'))).toMatchObject({
      scopes: ['read'],
    })
    const host = behaviorOf(bundle, targetOf(bundle, 'class.Host'))
    expect(host?.kind === 'class' && 'scopes' in host).toBe(false)
  })
})

describe('an installed Domain whose deployment says nothing of what its functions do', () => {
  const installed = (behaviorData?: 'read' | 'none') => {
    const bundle = publishedBehaviorBundle()
    bundle.domainId = 'local'
    bundle.installed = { instance: 'demo', origin: 'local.example.dev' }
    if (behaviorData) bundle.behaviorData = behaviorData
    return bundle
  }
  const unknown = (bundle: StudioSchemaBundle) =>
    projectBehavior(bundle, {}).index?.entries.filter((entry) => entry.id.endsWith('.unknown'))

  test('lists its Integrations as unknown, why on hover; never as none', () => {
    expect(unknown(installed('none'))).toEqual([
      expect.objectContaining({
        label: 'Unknown',
        group: 'index.integrations',
        quiet: true,
        title: 'This deployment publishes no behavior data: redeploy with a recent SDK to see it.',
      }),
    ])
    expect(unknown(installed('read'))).toEqual([])
    // a Publication's code is not published: nothing is said
    expect(unknown(publishedBehaviorBundle())).toEqual([])
  })

  test('says what its functions write is unknown, never that they write nothing', () => {
    const bundle = installed('none')
    const page = behaviorOf(bundle, targetOf(bundle, 'function.Host.retire'))
    expect(page).toMatchObject({ kind: 'function', noCode: 'instance' })
    expect(behaviorOf(bundle, targetOf(bundle, 'class.Host'))).toMatchObject({
      kind: 'class',
      noCode: 'instance',
    })
  })
})
