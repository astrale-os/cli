import type { InstanceDomain, InstanceMapDomain } from '@shared/contracts/project'

import { describe, expect, test } from 'bun:test'

import type { SceneNode } from '../scene/types'

import {
  behindOf,
  differs,
  driftOf,
  drifts,
  type InstalledDomain,
  installedDomains,
  liveScene,
} from './live'
import { dependencyLinkId, domainNodeId, originNodeId, OUTSIDE_GROUP, projectMap } from './map'
import { adminFacts, issuesFacts, REVISION } from './test-fixtures'

const ISSUES = domainNodeId('issues')
const ADMIN = domainNodeId('admin')
const SHELL = originNodeId('shell.astrale.ai')
const KERNEL = originNodeId('kernel.astrale.ai')
const STORIES = originNodeId('stories.example.dev')

/** What the instance runs: Issues of the Project, Shell it depends on, Stories alone; not Admin. */
const INSTALLED: InstalledDomain[] = [
  { origin: 'issues.astrale.ai', version: '0.8.8', revision: REVISION.issues },
  { origin: 'shell.astrale.ai', version: '0.3.0' },
  { origin: 'stories.example.dev', version: '1.0.0' },
]

const live = () => liveScene(projectMap([issuesFacts(), adminFacts()]), INSTALLED)

const node = (scene: ReturnType<typeof live>, id: string): SceneNode => {
  const found = scene.nodes.find((candidate) => candidate.id === id)
  if (!found) throw new Error(`no node ${id}`)
  return found
}
const stateOf = (scene: ReturnType<typeof live>, id: string) => {
  const { faded, absent, badges } = node(scene, id)
  return [faded ? 'faded' : absent ? 'dashed' : 'plain', badges?.map((badge) => badge.label)]
}

describe('the Project map in Live', () => {
  test('each Domain is in one of three states: installed, not installed, not in this Project', () => {
    const scene = live()
    expect(stateOf(scene, ISSUES)).toEqual(['plain', ['installed']])
    expect(stateOf(scene, ADMIN)).toEqual(['faded', ['not installed']])
    expect(stateOf(scene, SHELL)).toEqual(['dashed', ['not in this Project']])
    expect(stateOf(scene, STORIES)).toEqual(['dashed', ['not in this Project']])
    // the Kernel is the instance itself
    expect(stateOf(scene, KERNEL)).toEqual(['plain', undefined])
  })

  test('what only the instance runs gets a card of its own, apart, outside the Project', () => {
    const scene = live()
    expect(node(scene, STORIES)).toMatchObject({ group: OUTSIDE_GROUP, sublabel: '1.0.0' })
    expect(scene.groups.map((group) => group.id)).toContain(OUTSIDE_GROUP)
    const built = liveScene(projectMap([issuesFacts()]), [INSTALLED[2]!])
    expect(built.groups.filter((group) => group.id === OUTSIDE_GROUP)).toHaveLength(1)
  })

  test('the Index lists every card, in the state its card is drawn', () => {
    const entries = new Map(live().index!.entries.map((entry) => [entry.id, entry]))
    expect(entries.get(ISSUES)).not.toHaveProperty('state')
    expect(entries.get(ADMIN)).toMatchObject({ faded: true, state: { label: 'not installed' } })
    expect(entries.get(STORIES)).toMatchObject({ absent: true, group: OUTSIDE_GROUP })
    expect(entries.get(SHELL)).toMatchObject({ absent: true })
  })

  test('before the instance answers, the cards alone, in no state, their lines dashed', () => {
    const scene = liveScene(projectMap([issuesFacts(), adminFacts()]), undefined)
    expect(scene.nodes.every((each) => !each.faded && !each.absent && !each.badges)).toBe(true)
    // what the Project's code depends on is not what the instance runs
    expect(scene.links.length).toBeGreaterThan(0)
    expect(scene.links.every((link) => link.dashed)).toBe(true)
  })

  test('where the listing may leave Domains out, one it does not name is not listed', () => {
    const scene = liveScene(projectMap([issuesFacts(), adminFacts()]), INSTALLED, {
      partial: true,
    })
    expect(stateOf(scene, ADMIN)).toEqual(['faded', ['not listed']])
    expect(stateOf(scene, ISSUES)).toEqual(['plain', ['installed']])
    const entries = new Map(scene.index!.entries.map((entry) => [entry.id, entry]))
    expect(entries.get(ADMIN)).toMatchObject({ faded: true, state: { label: 'not listed' } })
  })

  test('a Domain whose origin Studio cannot read is unknown there, never not installed', () => {
    const scene = liveScene(projectMap([issuesFacts(), adminFacts()]), INSTALLED, {
      unread: new Set([ADMIN]),
    })
    expect(stateOf(scene, ADMIN)).toEqual(['faded', ['unknown']])
  })
})

describe('the lines of the map in Live', () => {
  /** What the instance gave the Schema of: Issues on Shell, Stories on Shell and Notes. */
  const MAP: InstanceMapDomain[] = [
    {
      origin: 'issues.astrale.ai',
      dependencies: [{ alias: 'shell', origin: 'shell.astrale.ai' }],
      icon: '<svg id="issues"/>',
    },
    { origin: 'shell.astrale.ai' },
    {
      origin: 'stories.example.dev',
      dependencies: [
        { alias: 'shell', origin: 'shell.astrale.ai' },
        { alias: 'notes', origin: 'notes.example.dev' },
      ],
      icon: '<svg id="stories"/>',
    },
  ]
  const scene = () =>
    liveScene(projectMap([issuesFacts(), adminFacts()]), INSTALLED, { partial: true, map: MAP })
  const link = (id: string) => scene().links.find((each) => each.id === id)

  test('are what each installed Schema depends on, drawn whole, never the Project’s code', () => {
    expect(link(dependencyLinkId('issues', 'shell'))).toMatchObject({
      from: { nodes: [ISSUES] },
      to: { nodes: [SHELL] },
    })
    expect(link(dependencyLinkId('issues', 'shell'))?.dashed).toBeUndefined()
    // its code depends on the Kernel; the Schema it runs there does not say so
    expect(link(dependencyLinkId('issues', 'kernel'))).toBeUndefined()
  })

  test('a Domain not installed keeps the lines its code draws, dashed', () => {
    const fromAdmin = scene().links.filter((each) => each.from.nodes?.includes(ADMIN))
    expect(fromAdmin.map((each) => each.id).sort()).toEqual([
      dependencyLinkId('admin', 'issues'),
      dependencyLinkId('admin', 'kernel'),
      dependencyLinkId('admin', 'shell'),
    ])
    expect(fromAdmin.every((each) => each.dashed)).toBe(true)
  })

  test('a Domain outside the Project draws its own, to a card for what no listing names', () => {
    const drawn = scene()
    const fromStories = drawn.links.filter((each) => each.from.nodes?.includes(STORIES))
    expect(fromStories.map((each) => each.to.nodes?.[0])).toEqual([
      SHELL,
      originNodeId('notes.example.dev'),
    ])
    expect(stateOf(drawn, originNodeId('notes.example.dev'))).toEqual(['faded', ['not listed']])
    expect(node(drawn, originNodeId('notes.example.dev')).group).toBe(OUTSIDE_GROUP)
  })

  test('a card wears the icon its installed Schema draws', () => {
    expect(node(scene(), STORIES).icon?.domain?.svg).toBe('<svg id="stories"/>')
    expect(node(scene(), ISSUES).icon?.domain?.svg).toBe('<svg id="issues"/>')
  })

  test('two Domains of the same name each say their origin', () => {
    const twin: InstalledDomain = { origin: 'issues.example.dev', version: '2.0.0' }
    const drawn = liveScene(projectMap([issuesFacts()]), [...INSTALLED, twin], { partial: true })
    expect(node(drawn, ISSUES).sublabel).toBe('issues.astrale.ai · 0.8.8')
    expect(node(drawn, originNodeId('issues.example.dev')).sublabel).toBe(
      'issues.example.dev · 2.0.0',
    )
    expect(node(drawn, SHELL).sublabel).toBe('0.3.0')
  })
})

describe('what the instance runs', () => {
  const listed = (input: Partial<InstanceDomain>): InstanceDomain => ({
    origin: 'shell.astrale.ai',
    name: 'unknown',
    ...input,
  })

  test('is named by the version its listing gives it, never by its deployment name', () => {
    const [exact, staged, draft, tagged, local] = [
      listed({ origin: 'a', name: '1.5.0', version: '1.5.0' }),
      listed({ origin: 'b', name: '1.5.0 · staging', version: '1.5.0 · staging' }),
      listed({ origin: 'c', name: '1.4.2 + 7 commits · a1b2c3d · staging' }),
      // a preview built on a release tag no Publication names
      listed({ origin: 'd', name: '0.0.0 · a1b2c3d · staging' }),
      listed({ origin: 'e', name: 'local', revision: REVISION.shell030 }),
    ]
    expect(installedDomains([local, tagged, draft, staged, exact])).toEqual([
      { origin: 'a', version: '1.5.0' },
      { origin: 'b', version: '1.5.0' },
      { origin: 'c' },
      { origin: 'd' },
      { origin: 'e', revision: REVISION.shell030 },
    ])
  })

  test('holds what the instance gave the Schema of, though its listing leaves it out', () => {
    expect(
      installedDomains(
        [listed({ origin: 'a', name: '1.5.0', version: '1.5.0' })],
        [{ origin: 'a' }, { origin: 'b', dependencies: [] }],
      ),
    ).toEqual([{ origin: 'a', version: '1.5.0' }, { origin: 'b' }])
  })

  test('differs from the Draft by Schema revision where both are known, else by version', () => {
    const issues = issuesFacts()
    const at = (revision: string | undefined, version?: string): InstalledDomain => ({
      origin: 'issues.astrale.ai',
      ...(version ? { version } : {}),
      ...(revision ? { revision } : {}),
    })
    expect(differs(issues, at(REVISION.issues, '0.1.0'))).toBe(false)
    expect(differs(issues, at(REVISION.issues091, '0.8.8'))).toBe(true)
    expect(differs(issues, at(undefined, '0.8.8'))).toBe(false)
    expect(differs(issues, at(undefined, '0.1.0'))).toBe(true)
    expect(differs(issues, at(undefined))).toBe(false)
    expect(drifts([issues, adminFacts()], [at(REVISION.issues091)])).toBe(true)
    expect(drifts([issues, adminFacts()], [at(REVISION.issues)])).toBe(false)
    // neither a revision nor a version to compare by: not known, which `differs` reads as level
    expect(driftOf(issues, at(undefined))).toBeUndefined()
    expect(driftOf(issues, at(REVISION.issues091))).toBe(true)
  })

  test('behind: the Domains an install brings level, by origin; unknown once one is not known', () => {
    const issues = issuesFacts()
    const admin = adminFacts()
    const level: InstalledDomain = { origin: 'issues.astrale.ai', revision: REVISION.issues }
    const older: InstalledDomain = { origin: 'issues.astrale.ai', revision: REVISION.issues091 }
    // Admin is not installed, Issues runs an older Schema: both are behind, sorted
    expect(behindOf([issues, admin], [older], false)).toEqual([
      'admin.astrale.ai',
      'issues.astrale.ai',
    ])
    expect(behindOf([issues], [level], false)).toEqual([])
    // a listing that may leave Domains out does not say Admin is not installed
    expect(behindOf([issues, admin], [level], true)).toBeUndefined()
    expect(behindOf([issues], [{ origin: 'issues.astrale.ai' }], false)).toBeUndefined()
    // a Domain whose origin Studio cannot read may run there under the one it declares
    const unread = { ...issues, summary: { ...issues.summary, originUnknown: true as const } }
    expect(behindOf([{ ...unread, local: { status: 'loading' } }], [level], false)).toBeUndefined()
  })
})
