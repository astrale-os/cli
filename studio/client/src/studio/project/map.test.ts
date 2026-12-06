import type { RemoteFailure } from '@shared/contracts/versions'

import { describe, expect, test } from 'bun:test'

import type { SceneNode } from '../scene/types'

import { bundledElk } from '../canvas/__tests__/bundled-elk'
import { closedLabels } from '../canvas/labels'
import { layoutArrangement } from '../canvas/layout'
import { estimateText, FONTS, READING_ZOOM, SECONDARY_TEXT } from '../canvas/metrics'
import { fitViewport } from '../canvas/viewport'
import { indexRows } from '../index-rail/model'
import { arrange } from '../scene/arrange'
import { draftOf } from './draft'
import { type DomainFacts, IDLE, LOADING, ready } from './facts'
import {
  MAP_DOMAIN_BUDGET,
  OUTSIDE_GROUP,
  PROJECT_GROUP,
  dependencyLinkId,
  dependencyVerdict,
  domainNodeId,
  linkVerdict,
  originNodeId,
  projectMap,
  targetOf,
  verdictTone,
} from './map'
import {
  ADMIN_BEHIND_SHELL,
  ADMIN_LOCAL,
  ADMIN_ON_ISSUES,
  ADMIN_ON_KERNEL,
  ADMIN_ON_SHELL,
  ISSUES_LOCAL,
  adminFacts,
  failure,
  issuesFacts,
  matrix,
  ok,
  okValue,
  report,
  standing,
  summary,
  unjudged,
} from './test-fixtures'
import { asksOf } from './words'

const node = (scene: ReturnType<typeof projectMap>, id: string): SceneNode => {
  const found = scene.nodes.find((candidate) => candidate.id === id)
  if (!found) throw new Error(`no node ${id}`)
  return found
}
const badges = (scene: ReturnType<typeof projectMap>, id: string) =>
  (node(scene, id).badges ?? []).map((badge) => badge.label)

/** Issues as published: 0.9.1, and nothing changed since. */
const SAME = report({ baseline: '0.9.1' })

/** Issues with one Class added since 0.9.1. */
const CHANGED = report({
  baseline: '0.9.1',
  level: 'minor',
  effective: 'minor',
  accepted: false,
  next: '0.10.0',
  changes: [
    {
      subject: 'issues.astrale.ai:class.Label',
      facet: 'class.reference',
      state: 'added',
      bump: 'minor',
      reason: 'addition',
    },
  ],
})

/** A hash as the map would show one: seven hex digits or more. */
const HASH = /\b[0-9a-f]{7,}\b/

describe('the Project map', () => {
  const scene = projectMap([adminFacts(), issuesFacts()])

  test('each Project Domain is one card: its name, its local version, one state at most', () => {
    const admin = node(scene, domainNodeId('admin'))
    // never published: the version it declares, and one word that says so
    expect(admin).toMatchObject({
      kind: 'Domain',
      label: 'Admin',
      sublabel: '0.1.0-beta.63',
      tone: 'node',
    })
    expect(admin.badges).toEqual([
      { label: 'new', tone: 'node', title: 'Never published', dot: true },
    ])
    // nothing else on a card: no counts, no rows of facts
    expect(admin.counts).toBeUndefined()
    expect(admin.rows).toBeUndefined()
    const published = projectMap([issuesFacts({ changes: ready(ok(SAME)) })])
    // a Draft equal to what is published says nothing but its version and the one published
    expect(node(published, domainNodeId('issues'))).toMatchObject({
      label: 'Issues',
      sublabel: '0.8.8 · published 0.9.1',
    })
    expect(node(published, domainNodeId('issues')).badges).toBeUndefined()
  })

  test('a card names the version published beside its own only where the two differ', () => {
    const sublabel = (facts: DomainFacts) =>
      node(projectMap([facts]), domainNodeId(facts.summary.id)).sublabel
    const declaring = (declared: string | null): DomainFacts =>
      issuesFacts({ local: ready({ ...ISSUES_LOCAL, declared }) })
    expect(sublabel(declaring('0.9.1'))).toBe('0.9.1')
    expect(sublabel(declaring('0.10.0'))).toBe('0.10.0 · published 0.9.1')
    expect(sublabel(declaring(null))).toBe('published 0.9.1')
    // until the registry answers, the local version alone
    expect(sublabel(issuesFacts({ standing: LOADING }))).toBe('0.8.8')
  })

  test('a card counts the schedules its Domain declares, by a clock in the trigger hue', () => {
    const counts = (triggers: number | undefined) =>
      node(
        projectMap([
          issuesFacts({ local: ready({ ...ISSUES_LOCAL, ...(triggers ? { triggers } : {}) }) }),
        ]),
        domainNodeId('issues'),
      ).counts
    expect(counts(3)).toEqual([
      { label: 'schedules', value: 3, glyph: 'schedule', tone: 'trigger' },
    ])
    expect(counts(1)).toEqual([{ label: 'schedule', value: 1, glyph: 'schedule', tone: 'trigger' }])
    // a Domain nothing starts keeps its card bare
    expect(counts(undefined)).toBeUndefined()
  })

  test('the map shows no hash: revisions and commits are read on a page', () => {
    const shown = [scene, projectMap([issuesFacts({ changes: ready(ok(CHANGED)) })])]
      .flatMap((map) => [
        ...map.nodes.flatMap((card) => [
          card.label,
          card.sublabel,
          ...(card.badges ?? []).flatMap((badge) => [badge.label, badge.title]),
        ]),
        ...map.links.map((link) => link.label),
      ])
      .filter((text): text is string => typeof text === 'string')
    expect(shown.filter((text) => HASH.test(text))).toEqual([])
  })

  test('the Index lists the Project’s Domains first, the ones outside it quieter, and no line', () => {
    const rows = indexRows(scene, new Set())
    expect(
      rows.map((row) =>
        row.type === 'group'
          ? ['group', row.label, row.count, row.quiet ?? false]
          : row.type === 'item'
            ? ['item', row.label, row.state?.label, row.quiet ?? false]
            : [row.type],
      ),
    ).toEqual([
      ['group', 'This Project', 2, false],
      ['item', 'Admin', 'new', false],
      ['item', 'Issues', 'new', false],
      ['group', 'Outside this Project', 2, true],
      ['item', 'Kernel', undefined, true],
      ['item', 'Shell', undefined, true],
    ])
    expect(rows[1]).toMatchObject({ id: domainNodeId('admin'), group: PROJECT_GROUP })
  })
  test('each Domain is drawn by its own icon: its Schema’s, or what a dependent holds of it', () => {
    const art = (name: string) => `<svg><title>${name}</title></svg>`
    const drawn = projectMap([
      adminFacts({
        local: ready({
          ...ADMIN_LOCAL,
          icon: art('admin'),
          dependencies: ADMIN_LOCAL.dependencies.map((dependency) =>
            dependency.alias === 'kernel'
              ? dependency
              : { ...dependency, icon: art(`${dependency.alias}, as Admin holds it`) },
          ),
        }),
      }),
      issuesFacts({ local: ready({ ...ISSUES_LOCAL, icon: art('issues') }) }),
    ])
    const icon = (id: string) => node(drawn, id).icon
    expect(icon(domainNodeId('admin'))).toEqual({
      domain: { origin: 'admin.astrale.ai', svg: art('admin') },
    })
    // a Project Domain's own reading stands over a dependent's
    expect(icon(domainNodeId('issues'))).toEqual({
      domain: { origin: 'issues.astrale.ai', svg: art('issues') },
    })
    expect(icon(originNodeId('shell.astrale.ai'))).toEqual({
      domain: { origin: 'shell.astrale.ai', svg: art('shell, as Admin holds it') },
    })
    // the Kernel declares none: it is drawn by its own mark, as any Domain without one by a filler
    expect(icon(originNodeId('kernel.astrale.ai'))).toEqual({
      domain: { origin: 'kernel.astrale.ai' },
    })
    expect(node(scene, domainNodeId('admin')).icon).toEqual({
      domain: { origin: 'admin.astrale.ai' },
    })
    // the Index lists a Domain by the same icon
    const row = indexRows(drawn, new Set()).find(
      (candidate) => candidate.type === 'item' && candidate.id === domainNodeId('admin'),
    )
    expect(row).toMatchObject({
      icon: { domain: { origin: 'admin.astrale.ai', svg: art('admin') } },
    })
  })

  test('Domains outside the Project are quieter cards, never absent', () => {
    const kernel = node(scene, originNodeId('kernel.astrale.ai'))
    const shell = node(scene, originNodeId('shell.astrale.ai'))
    expect(kernel).toMatchObject({ kind: 'other Domain', tone: 'muted', group: OUTSIDE_GROUP })
    // read-only: they carry no state of their own
    expect(kernel.badges).toBeUndefined()
    expect(shell.badges).toBeUndefined()
    expect(scene.groups).toEqual([{ id: OUTSIDE_GROUP, label: 'Outside this Project' }])
    // a Project Domain depended on is linked to its own card, not drawn again outside
    expect(
      scene.nodes.some((candidate) => candidate.id === originNodeId('issues.astrale.ai')),
    ).toBe(false)
  })

  test('each dependency is one link, quiet unless a newer version breaks it', () => {
    expect(scene.linkNames).toBe('focus')
    expect(scene.links.map((link) => [link.id, link.name, link.label, link.tone])).toEqual([
      [dependencyLinkId('admin', 'issues'), 'Admin → Issues', '', undefined],
      [dependencyLinkId('admin', 'kernel'), 'Admin → Kernel', '', undefined],
      [dependencyLinkId('admin', 'shell'), 'Admin → Shell', '', undefined],
      [dependencyLinkId('issues', 'kernel'), 'Issues → Kernel', '', undefined],
      [dependencyLinkId('issues', 'shell'), 'Issues → Shell', '', undefined],
    ])
    const toIssues = scene.links[0]!
    expect(toIssues.from.nodes).toEqual([domainNodeId('admin')])
    expect(toIssues.to.nodes).toEqual([domainNodeId('issues')])
    expect(toIssues.directed).toBe(true)
    // a version above the one built against breaks Admin: its line says so, in the warning tone
    const breaking = projectMap([
      adminFacts({
        compatibility: ready(
          matrix(ADMIN_LOCAL, [ADMIN_ON_ISSUES, ADMIN_ON_KERNEL, ADMIN_BEHIND_SHELL]),
        ),
      }),
      issuesFacts(),
    ])
    const toShell = breaking.links.find((link) => link.id === dependencyLinkId('admin', 'shell'))!
    expect([toShell.label, toShell.tone]).toEqual(['breaks', 'warning'])
  })

  test('the same answers draw the same scene; a new answer draws a new one', () => {
    expect(projectMap([adminFacts(), issuesFacts()]).key).toBe(scene.key)
    expect(projectMap([adminFacts(), issuesFacts({ changes: LOADING })]).key).not.toBe(scene.key)
  })

  test('a map of few Domains stands as a stack, unnamed at rest, and reads whole at 1280 × 720 beside the Inspector', async () => {
    const services = issuesFacts({
      summary: summary('services', 'services.astrale.ai'),
      local: ready({
        ...ISSUES_LOCAL,
        domainId: 'services',
        origin: 'services.astrale.ai',
        dependencies: [ISSUES_LOCAL.dependencies[0]!],
      }),
    })
    const map = projectMap([adminFacts(), issuesFacts(), services])
    const arrangement = arrange(map, { collapsed: new Set() })
    const placement = await layoutArrangement(arrangement, 'compact', estimateText, bundledElk())
    const box = (id: string) => placement.boxes.get(id)!
    const below = (upper: string, lower: string) => box(upper).y + box(upper).height <= box(lower).y
    // what each Domain depends on stands below it, the Domains outside the Project lowest
    expect(below(domainNodeId('admin'), domainNodeId('issues'))).toBe(true)
    expect(below(domainNodeId('issues'), originNodeId('kernel.astrale.ai'))).toBe(true)
    expect(below(domainNodeId('services'), originNodeId('shell.astrale.ai'))).toBe(true)
    // at rest, no line says its name
    expect(closedLabels(map, arrangement, placement, estimateText).size).toBe(0)
    // the pane a 1280 × 720 window leaves the map with the Inspector open, under the toolbar
    // and over the composer: the smallest text a card or a line carries reads as the Index's
    const pane = { width: 820, height: 672 }
    const insets = { top: 44, right: 0, bottom: 88, left: 0 }
    const { zoom } = fitViewport(placement.bounds, pane, { insets, maxZoom: READING_ZOOM })
    expect(zoom).toBe(READING_ZOOM)
    expect(Math.min(FONTS.badge.size, FONTS.linkLabel.size) * zoom).toBeCloseTo(SECONDARY_TEXT)
  })
})

describe('a Draft on a card', () => {
  const card = (facts: DomainFacts) => node(projectMap([facts]), domainNodeId(facts.summary.id))

  test('changed: how many things of the Schema changed, since the version published', () => {
    const issues = card(issuesFacts({ changes: ready(ok(CHANGED)) }))
    expect(issues.sublabel).toBe('0.8.8 · published 0.9.1')
    expect(issues.badges).toEqual([
      {
        label: '1 change',
        tone: 'node',
        title: 'Differs from 0.9.1, the latest published version',
        dot: true,
      },
    ])
    expect(draftOf(issuesFacts({ changes: ready(ok(CHANGED)) }))).toMatchObject({
      kind: 'changed',
      next: '0.10.0',
      rows: [{ sign: '+', name: 'Label', noun: 'Class' }],
    })
  })

  test('while it is compared, it says so in a word, and no dot', () => {
    expect(card(issuesFacts({ changes: LOADING })).badges).toEqual([
      { label: 'reading…', tone: 'muted', title: 'Comparing it with what is published' },
    ])
  })

  test('a comparison that gives no answer keeps the versions, and says why on hover', () => {
    const issues = card(
      issuesFacts({ changes: ready(failure('failed', 'the platform refuses its sources')) }),
    )
    expect(issues.sublabel).toBe('0.8.8 · published 0.9.1')
    expect(issues.badges).toEqual([
      {
        label: 'can’t compare',
        tone: 'muted',
        title: 'the platform refuses its sources',
        dot: true,
      },
    ])
  })

  const statuses: Array<[RemoteFailure['status'], string]> = [
    ['signed-out', 'signed out'],
    ['offline', 'offline'],
    ['not-found', 'not found'],
    ['refused', 'refused'],
    ['failed', 'can’t tell'],
  ]
  for (const [status, words] of statuses)
    test(`a registry that answers ${status} is said in two words, its sentence on hover`, () => {
      const answer = failure(status, `the registry said ${status}`)
      const issues = card(
        issuesFacts({
          changes: ready(answer),
          standing: ready(
            standing(ISSUES_LOCAL, { kind: 'undetermined', reason: 'unread' }, answer),
          ),
        }),
      )
      expect(issues.badges).toHaveLength(1)
      expect(issues.badges?.[0]).toMatchObject({ label: words, tone: 'muted', dot: true })
      expect(issues.badges?.[0]?.title).toContain('issues.astrale.ai')
    })

  test('what keeps the Schema unread is its one state, said once', () => {
    const stale = adminFacts({
      summary: summary('admin', 'admin.astrale.ai', {
        dependencies: {
          status: 'stale',
          installRoot: '/workspace/admin',
          lockfile: '/workspace/admin/pnpm-lock.yaml',
          command: { cwd: '/workspace/admin', argv: ['pnpm', 'install', '--frozen-lockfile'] },
          differences: [
            { name: '@astrale-os/sdk', locked: '0.6.0-beta.76', installed: '0.6.0-beta.18' },
          ],
          transitive: 4,
        },
      }),
      local: ready({
        ...ADMIN_LOCAL,
        revision: null,
        revisionError: 'The SDK refused the Schema.',
      }),
    })
    expect(badges(projectMap([stale]), domainNodeId('admin'))).toEqual(['install needed'])
    // its unread Schema asks nothing of its own: the Project's install line asks for it
    expect(
      asksOf([
        adminFacts({
          summary: summary('admin', 'admin.astrale.ai', {
            dependencies: {
              status: 'missing',
              installRoot: '/workspace/admin',
              lockfile: '/workspace/admin/pnpm-lock.yaml',
              command: { cwd: '/workspace/admin', argv: ['pnpm', 'install', '--frozen-lockfile'] },
            },
          }),
          local: ready({ ...ADMIN_LOCAL, revision: null }),
        }),
      ]),
    ).toEqual([])
    // installed as pinned, a Schema the SDK does not admit is invalid; one not read in time is
    // only not read
    const admitted = (revisionError: string) =>
      card(adminFacts({ local: ready({ ...ADMIN_LOCAL, revision: null, revisionError }) }))
        .badges?.[0]
    expect(admitted('The SDK does not admit the Schema.')).toMatchObject({
      label: 'invalid Schema',
      tone: 'warning',
    })
    expect(admitted('Timed out after 30 s.')).toMatchObject({ label: 'unavailable', tone: 'muted' })
    expect(card(adminFacts({ local: { status: 'error', message: 'EACCES' } })).badges).toEqual([
      { label: 'unreadable', tone: 'warning', title: 'EACCES', dot: true },
    ])
  })
})

describe('the cost guard', () => {
  test(`at most ${MAP_DOMAIN_BUDGET} Domains are drawn; the rest are folded and said`, () => {
    const many: DomainFacts[] = Array.from({ length: MAP_DOMAIN_BUDGET + 5 }, (_, index) =>
      unjudged(
        issuesFacts({
          summary: summary(`domain-${index}`, `d${index}.astrale.test`),
          local: ready({
            ...ISSUES_LOCAL,
            domainId: `domain-${index}`,
            origin: `d${index}.astrale.test`,
            dependencies: [],
          }),
          dependencies: IDLE,
        }),
      ),
    )
    const scene = projectMap(many)
    expect(scene.nodes).toHaveLength(MAP_DOMAIN_BUDGET)
    expect(scene.folded[0]).toEqual({
      label: 'Domains',
      count: 5,
      reason: `not drawn: the map draws at most ${MAP_DOMAIN_BUDGET}; the Project panel lists every one`,
    })
  })
})

describe('map ids', () => {
  test('every id names its target', () => {
    expect(targetOf(domainNodeId('admin'))).toEqual({ kind: 'domain', domainId: 'admin' })
    expect(targetOf(originNodeId('shell.astrale.ai'))).toEqual({
      kind: 'origin',
      origin: 'shell.astrale.ai',
    })
    expect(targetOf(dependencyLinkId('domain-a14a2db6', 'shell'))).toEqual({
      kind: 'dependency',
      domainId: 'domain-a14a2db6',
      alias: 'shell',
    })
    expect(targetOf(undefined)).toBeUndefined()
    expect(targetOf('class.Fleet')).toBeUndefined()
  })
})

describe('a link verdict', () => {
  test('follows the compatibility fact', () => {
    expect(linkVerdict(LOADING, undefined)).toEqual({
      label: 'judging…',
      breaks: false,
      judged: false,
    })
    expect(linkVerdict({ status: 'error', message: 'down' }, undefined)).toEqual({
      label: 'can’t tell',
      breaks: false,
      judged: false,
      title: 'down',
    })
    expect(linkVerdict(IDLE, undefined)).toEqual({ breaks: false, judged: false })
    // a version above the one built against that breaks is a warning; one below it is not
    expect(linkVerdict(ready(null), ADMIN_BEHIND_SHELL)).toEqual({
      label: 'breaks on 1 of 3 newer',
      breaks: true,
      judged: true,
    })
    expect(verdictTone(linkVerdict(ready(null), ADMIN_BEHIND_SHELL))).toBe('warning')
    expect(linkVerdict(ready(null), ADMIN_ON_SHELL)).toEqual({
      label: 'holds on the newer one',
      breaks: false,
      judged: true,
    })
    expect(verdictTone(linkVerdict(ready(null), ADMIN_ON_SHELL))).toBe('success')
  })

  test('nothing is judged, or awaited, of a dependency the registry carries nothing of', () => {
    expect(linkVerdict(ready(null), ADMIN_ON_KERNEL)).toEqual({ breaks: false, judged: true })
    // while the verdicts are still read, no line says anything
    const reading = projectMap([issuesFacts({ compatibility: LOADING })])
    expect(reading.links.map((link) => link.label)).toEqual(['', ''])
    expect(dependencyVerdict(issuesFacts({ compatibility: LOADING }), 'kernel.astrale.ai')).toEqual(
      { breaks: false, judged: true },
    )
    // a Project copy of it is still judged, and said when it breaks
    const local = {
      domainId: 'kernel',
      verdict: ok({ ...okValue(okValue(ADMIN_ON_SHELL.publications!)[4]!.verdict) }),
    }
    expect(linkVerdict(ready(null), { ...ADMIN_ON_KERNEL, local })).toEqual({
      label: 'breaks the Project copy',
      breaks: true,
      judged: true,
    })
  })

  test('a Project copy that breaks is said even when the registry cannot answer', () => {
    const local = {
      domainId: 'issues',
      verdict: ok({
        ...okValue(okValue(ADMIN_ON_SHELL.publications!)[4]!.verdict),
      }),
    }
    expect(
      linkVerdict(ready(null), { ...ADMIN_ON_SHELL, publications: failure('offline'), local }),
    ).toMatchObject({ label: 'breaks the Project copy', breaks: true })
    expect(linkVerdict(ready(null), { ...ADMIN_ON_SHELL, local })).toMatchObject({
      label: 'holds on the newer one · breaks the Project copy',
      breaks: true,
    })
  })
})
