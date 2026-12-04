import type { InstanceDomain } from '@shared/contracts/workspace'

import { describe, expect, test } from 'bun:test'

import type { SceneNode } from '../scene/types'

import { domainNodeId, originNodeId, OUTSIDE_GROUP, projectWorkspace } from '../workspace/project'
import { adminFacts, issuesFacts, REVISION } from '../workspace/test-fixtures'
import { differs, drifts, type InstalledDomain, installedDomains, liveScene } from './live'

const ISSUES = domainNodeId('issues')
const ADMIN = domainNodeId('admin')
const SHELL = originNodeId('shell.astrale.ai')
const KERNEL = originNodeId('kernel.astrale.ai')
const STORIES = originNodeId('stories.example.dev')

/** What the instance runs: Issues of the Project, Shell it depends on, Stories alone; not Admin. */
const INSTALLED: InstalledDomain[] = [
  { origin: 'issues.astrale.ai', version: '0.8.8', revision: REVISION.issues, past: false },
  { origin: 'shell.astrale.ai', version: '0.3.0', past: false },
  { origin: 'stories.example.dev', version: '1.0.0', past: false },
]

const live = () => liveScene(projectWorkspace([issuesFacts(), adminFacts()]), INSTALLED)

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
    const built = liveScene(projectWorkspace([issuesFacts()]), [INSTALLED[2]!])
    expect(built.groups.filter((group) => group.id === OUTSIDE_GROUP)).toHaveLength(1)
  })

  test('the Index lists every card, in the state its card is drawn', () => {
    const entries = new Map(live().index!.entries.map((entry) => [entry.id, entry]))
    expect(entries.get(ISSUES)).not.toHaveProperty('state')
    expect(entries.get(ADMIN)).toMatchObject({ faded: true, state: { label: 'not installed' } })
    expect(entries.get(STORIES)).toMatchObject({ absent: true, group: OUTSIDE_GROUP })
    expect(entries.get(SHELL)).toMatchObject({ absent: true })
  })

  test('a line from a Domain the instance does not run is dashed', () => {
    const scene = live()
    const fromAdmin = scene.links.filter((link) => link.from.nodes?.includes(ADMIN))
    expect(fromAdmin.length).toBeGreaterThan(0)
    expect(fromAdmin.every((link) => link.dashed)).toBe(true)
  })

  test('before the instance answers, the cards alone, in no state', () => {
    const scene = liveScene(projectWorkspace([issuesFacts(), adminFacts()]), undefined)
    expect(scene.nodes.every((each) => !each.faded && !each.absent && !each.badges)).toBe(true)
  })
})

describe('what the instance runs', () => {
  const listed = (input: Partial<InstanceDomain>): InstanceDomain => ({
    origin: 'shell.astrale.ai',
    name: 'unknown',
    ...input,
  })

  test('is named by its version, never its environment or commit', () => {
    const [exact, staged, draft, local] = [
      listed({ origin: 'a', name: '1.5.0', version: '1.5.0' }),
      listed({ origin: 'b', name: '1.5.0 · staging', version: '1.5.0 · staging' }),
      listed({ origin: 'c', name: '1.4.2 + 7 commits · a1b2c3d · staging' }),
      listed({ origin: 'd', name: 'local', revision: REVISION.shell030 }),
    ]
    expect(installedDomains([local, draft, staged, exact])).toEqual([
      { origin: 'a', version: '1.5.0', past: false },
      { origin: 'b', version: '1.5.0', past: false },
      { origin: 'c', version: '1.4.2', past: true },
      { origin: 'd', revision: REVISION.shell030, past: true },
    ])
  })

  test('differs from the Draft by Schema revision where both are known, else by version', () => {
    const issues = issuesFacts()
    const at = (revision: string | undefined, version?: string): InstalledDomain => ({
      origin: 'issues.astrale.ai',
      ...(version ? { version } : {}),
      ...(revision ? { revision } : {}),
      past: false,
    })
    expect(differs(issues, at(REVISION.issues, '0.1.0'))).toBe(false)
    expect(differs(issues, at(REVISION.issues091, '0.8.8'))).toBe(true)
    expect(differs(issues, at(undefined, '0.8.8'))).toBe(false)
    expect(differs(issues, at(undefined, '0.1.0'))).toBe(true)
    expect(differs(issues, at(undefined))).toBe(false)
    expect(drifts([issues, adminFacts()], [at(REVISION.issues091)])).toBe(true)
    expect(drifts([issues, adminFacts()], [at(REVISION.issues)])).toBe(false)
  })
})
