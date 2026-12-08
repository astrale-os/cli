import { describe, expect, test } from 'bun:test'

import type { SceneNode } from '../scene/types'

import { bundledElk } from '../canvas/__tests__/bundled-elk'
import { closedLabels } from '../canvas/labels'
import { layoutArrangement } from '../canvas/layout'
import { estimateText, FONTS, READING_ZOOM, SECONDARY_TEXT } from '../canvas/metrics'
import { fitViewport } from '../canvas/viewport'
import { arrange } from '../scene/arrange'
import { type DomainFacts, IDLE, LOADING, ready } from './facts'
import {
  MAP_DOMAIN_BUDGET,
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
  ADMIN_ON_KERNEL,
  ADMIN_ON_SHELL,
  ISSUES_LOCAL,
  adminFacts,
  failure,
  issuesFacts,
  ok,
  okValue,
  report,
  standing,
  summary,
  unjudged,
} from './test-fixtures'

const node = (scene: ReturnType<typeof projectMap>, id: string): SceneNode => {
  const found = scene.nodes.find((candidate) => candidate.id === id)
  if (!found) throw new Error(`no node ${id}`)
  return found
}
const card = (facts: DomainFacts) => node(projectMap([facts]), domainNodeId(facts.summary.id))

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

  test('a card names the version published beside its own only where the two differ', () => {
    const declaring = (declared: string | null): DomainFacts =>
      issuesFacts({ local: ready({ ...ISSUES_LOCAL, declared }) })
    expect(card(declaring('0.9.1')).sublabel).toBe('0.9.1')
    expect(card(declaring('0.10.0')).sublabel).toBe('0.10.0 · published 0.9.1')
    expect(card(declaring(null)).sublabel).toBe('published 0.9.1')
    // until the registry answers, the local version alone
    expect(card(issuesFacts({ standing: LOADING })).sublabel).toBe('0.8.8')
  })

  test('a card counts the schedules its Domain declares, by a clock in the trigger hue', () => {
    const counts = (triggers: number | undefined) =>
      card(issuesFacts({ local: ready({ ...ISSUES_LOCAL, ...(triggers ? { triggers } : {}) }) }))
        .counts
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

  test('an outside Domain wears the icon a dependent holds of it; a Project Domain its own', () => {
    const art = (name: string) => `<svg><title>${name}</title></svg>`
    const drawn = projectMap([
      adminFacts({
        local: ready({
          ...ADMIN_LOCAL,
          dependencies: ADMIN_LOCAL.dependencies.map((dependency) => ({
            ...dependency,
            icon: art(`${dependency.alias}, as Admin holds it`),
          })),
        }),
      }),
      issuesFacts({ local: ready({ ...ISSUES_LOCAL, icon: art('issues') }) }),
    ])
    expect(node(drawn, originNodeId('shell.astrale.ai')).icon).toEqual({
      domain: { origin: 'shell.astrale.ai', svg: art('shell, as Admin holds it') },
    })
    expect(node(drawn, domainNodeId('issues')).icon).toEqual({
      domain: { origin: 'issues.astrale.ai', svg: art('issues') },
    })
  })

  test('a dependency on a Project Domain links to its card, never drawn again outside', () => {
    const toIssues = scene.links.find((link) => link.id === dependencyLinkId('admin', 'issues'))!
    expect([toIssues.from.nodes, toIssues.to.nodes, toIssues.directed]).toEqual([
      [domainNodeId('admin')],
      [domainNodeId('issues')],
      true,
    ])
    expect(scene.nodes.map((candidate) => candidate.id)).not.toContain(
      originNodeId('issues.astrale.ai'),
    )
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

describe('a card says one state at most', () => {
  const offline = failure('offline', 'the registry said offline')
  const unadmitted = (revisionError: string) =>
    adminFacts({ local: ready({ ...ADMIN_LOCAL, revision: null, revisionError }) })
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
    local: ready({ ...ADMIN_LOCAL, revision: null, revisionError: 'The SDK refused the Schema.' }),
  })
  const cases: Array<[string, DomainFacts, SceneNode['badges']]> = [
    [
      'never published: one word that says so',
      adminFacts(),
      [{ label: 'new', tone: 'node', title: 'Never published', dot: true }],
    ],
    [
      'equal to what is published: nothing but its versions',
      issuesFacts({ changes: ready(ok(report({ baseline: '0.9.1' }))) }),
      undefined,
    ],
    [
      'changed: how many things changed, since the version published',
      issuesFacts({ changes: ready(ok(CHANGED)) }),
      [
        {
          label: '1 change',
          tone: 'node',
          title: 'Differs from 0.9.1, the latest published version',
          dot: true,
        },
      ],
    ],
    [
      'while it is compared: a word, and no dot',
      issuesFacts({ changes: LOADING }),
      [{ label: 'reading…', tone: 'muted', title: 'Comparing it with what is published' }],
    ],
    [
      'a comparison that gives no answer: why, on hover',
      issuesFacts({ changes: ready(failure('failed', 'the platform refuses its sources')) }),
      [
        {
          label: 'can’t compare',
          tone: 'muted',
          title: 'the platform refuses its sources',
          dot: true,
        },
      ],
    ],
    [
      'a registry that fails to answer: two words, its sentence on hover',
      issuesFacts({
        changes: ready(offline),
        standing: ready(standing(ISSUES_LOCAL, { kind: 'undetermined', reason: 'u' }, offline)),
      }),
      [
        {
          label: 'offline',
          tone: 'muted',
          dot: true,
          title: expect.stringContaining('issues.astrale.ai'),
        },
      ],
    ],
    // installed as pinned, a Schema the SDK does not admit is invalid; one not read in time is
    // only not read
    [
      'a Schema the SDK does not admit',
      unadmitted('The SDK does not admit the Schema.'),
      [expect.objectContaining({ label: 'invalid Schema', tone: 'warning' })],
    ],
    [
      'a Schema not read in time',
      unadmitted('Timed out after 30 s.'),
      [expect.objectContaining({ label: 'unavailable', tone: 'muted' })],
    ],
    // what keeps the Schema unread is its one state, said once
    [
      'dependencies not installed as locked',
      stale,
      [expect.objectContaining({ label: 'install needed' })],
    ],
    [
      'local facts that cannot be read',
      adminFacts({ local: { status: 'error', message: 'EACCES' } }),
      [{ label: 'unreadable', tone: 'warning', title: 'EACCES', dot: true }],
    ],
  ]
  test.each(cases)('%s', (_name, facts, badges) => {
    expect(card(facts).badges).toEqual(badges)
  })
})

describe('a link verdict', () => {
  /** A verdict of the Project's own copy of a dependency, that breaks. */
  const breakingCopy = (domainId: string) => ({
    domainId,
    verdict: ok({ ...okValue(okValue(ADMIN_ON_SHELL.publications!)[4]!.verdict) }),
  })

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
  })

  test('a Project copy that breaks is said, whatever the registry answers', () => {
    expect(linkVerdict(ready(null), { ...ADMIN_ON_KERNEL, local: breakingCopy('kernel') })).toEqual(
      { label: 'breaks the Project copy', breaks: true, judged: true },
    )
    expect(
      linkVerdict(ready(null), {
        ...ADMIN_ON_SHELL,
        publications: failure('offline'),
        local: breakingCopy('issues'),
      }),
    ).toMatchObject({ label: 'breaks the Project copy', breaks: true })
    expect(
      linkVerdict(ready(null), { ...ADMIN_ON_SHELL, local: breakingCopy('issues') }),
    ).toMatchObject({
      label: 'holds on the newer one · breaks the Project copy',
      breaks: true,
    })
  })
})
