import type { PublicationRelation, RemoteFailure } from '@shared/contracts/versions'

import { describe, expect, test } from 'bun:test'

import type { SceneNode } from '../scene/types'

import { bundledElk } from '../canvas/__tests__/bundled-elk'
import { closedLabels } from '../canvas/labels'
import { layoutArrangement } from '../canvas/layout'
import { estimateText, FONTS, READING_ZOOM, SECONDARY_TEXT } from '../canvas/metrics'
import { fitViewport } from '../canvas/viewport'
import { indexRows } from '../index-rail/model'
import { arrange } from '../scene/arrange'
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
  projectWorkspace,
  targetOf,
  verdictTone,
} from './project'
import {
  ADMIN_BEHIND_SHELL,
  ADMIN_LOCAL,
  ADMIN_ON_KERNEL,
  ADMIN_ON_SHELL,
  ISSUES_INDEX,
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
import { asksOf } from './words'

const node = (scene: ReturnType<typeof projectWorkspace>, id: string): SceneNode => {
  const found = scene.nodes.find((candidate) => candidate.id === id)
  if (!found) throw new Error(`no node ${id}`)
  return found
}
const badges = (scene: ReturnType<typeof projectWorkspace>, id: string) =>
  (node(scene, id).badges ?? []).map((badge) => badge.label)

/** A hash as the map would show one: seven hex digits or more. */
const HASH = /\b[0-9a-f]{7,}\b/

describe('the Project map', () => {
  const scene = projectWorkspace([adminFacts(), issuesFacts()])

  test('each Project Domain is one card: name, declared version, its state in a word', () => {
    const admin = node(scene, domainNodeId('admin'))
    expect(admin).toMatchObject({
      kind: 'Domain',
      label: 'Admin',
      sublabel: '0.1.0-beta.63',
      tone: 'node',
    })
    // Admin's Project declares no Environment: the platform judges no changes of it, and the
    // card says so where it publishes, not as a warning
    expect(badges(scene, domainNodeId('admin'))).toEqual(['unpublished'])
    expect(admin.rows?.find((row) => row.label === 'publishes to')?.detail).toBe('no Environment')
    const issues = node(scene, domainNodeId('issues'))
    expect(issues).toMatchObject({ label: 'Issues', sublabel: '0.8.8' })
    // a dot and a word; the sentence is read on hover or selection
    expect(issues.badges?.[0]).toEqual({
      label: 'behind',
      tone: 'warning',
      dot: true,
      title:
        'Behind: 0.8.8 is below the latest Publication, 0.9.1, whose Schema revision differs from these sources.',
    })
    expect(issues.counts).toEqual([{ label: 'changes', value: 0 }])
    expect(issues.rows?.map((row) => [row.label, row.detail])).toEqual([
      ['latest', '0.9.1'],
      ['publishes to', 'development · production'],
    ])
    expect(issues.keywords).toEqual(['issues.astrale.ai', '@astrale-domains/issues'])
  })

  test('the map shows no hash: revisions and commits are read on a page', () => {
    const shown = [
      ...scene.nodes.flatMap((card) => [
        card.label,
        card.sublabel,
        ...(card.badges ?? []).map((badge) => badge.label),
        ...(card.rows ?? []).map((row) => row.detail),
      ]),
      ...scene.links.map((link) => link.label),
    ].filter((text): text is string => typeof text === 'string')
    expect(shown.filter((text) => HASH.test(text))).toEqual([])
  })

  test('the Index lists the Project’s Domains first, the ones outside it quieter, and no line', () => {
    const rows = indexRows(scene, { query: '', hidden: new Set() }, new Set())
    expect(
      rows.map((row) =>
        row.type === 'group'
          ? ['group', row.label, row.count, row.quiet ?? false]
          : row.type === 'item'
            ? [row.kind, row.label, row.sublabel, row.quiet ?? false]
            : [row.type],
      ),
    ).toEqual([
      ['group', 'This Project', 2, false],
      ['Domain', 'Admin', '0.1.0-beta.63', false],
      ['Domain', 'Issues', '0.8.8', false],
      ['group', 'Outside this Project', 2, true],
      ['Domain', 'Kernel', undefined, true],
      ['Domain', 'Shell', undefined, true],
    ])
    expect(rows[1]).toMatchObject({ id: domainNodeId('admin'), group: PROJECT_GROUP })
  })
  test('each Domain is drawn by its own icon: its Schema’s, or what a dependent holds of it', () => {
    const art = (name: string) => `<svg><title>${name}</title></svg>`
    const drawn = projectWorkspace([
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
    const row = indexRows(drawn, { query: '', hidden: new Set() }, new Set()).find(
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
    // the registry carries nothing of the Kernel: its card says no registry answer
    expect(kernel.badges).toBeUndefined()
    expect(shell.badges).toEqual([
      {
        label: '6 Publications',
        tone: 'muted',
        dot: true,
        title: 'The registry lists 6 Publications of shell.astrale.ai.',
      },
    ])
    expect(scene.groups).toEqual([{ id: OUTSIDE_GROUP, label: 'Outside this Project' }])
    // a Project Domain depended on is linked to its own card, not drawn again outside
    expect(
      scene.nodes.some((candidate) => candidate.id === originNodeId('issues.astrale.ai')),
    ).toBe(false)
  })

  test('each dependency is one link, in its verdict’s tone, named only when focused', () => {
    // the cards it joins name the two Domains; the line says the versions built against and the
    // verdict, drawn when its Domain is selected or the pointer is on it
    expect(scene.linkNames).toBe('focus')
    expect(
      scene.links.map((link) => [link.id, link.name, link.label, link.tone, link.dashed]),
    ).toEqual([
      [
        dependencyLinkId('admin', 'issues'),
        'Admin → Issues',
        'Project copy · holds on the newest',
        'success',
        undefined,
      ],
      // the SDK ships the Kernel: nothing to say but its revision, read on its page
      [dependencyLinkId('admin', 'kernel'), 'Admin → Kernel', '', undefined, undefined],
      [
        dependencyLinkId('admin', 'shell'),
        'Admin → Shell',
        // the versions that break are below 0.3.0: Admin is past them, and its link holds
        '0.3.0 · holds on the newer one',
        'success',
        undefined,
      ],
      [dependencyLinkId('issues', 'kernel'), 'Issues → Kernel', '', undefined, undefined],
      [
        dependencyLinkId('issues', 'shell'),
        'Issues → Shell',
        '0.3.0 · holds on the newer one',
        'success',
        undefined,
      ],
    ])
    const toIssues = scene.links[0]!
    expect(toIssues.from.nodes).toEqual([domainNodeId('admin')])
    expect(toIssues.to.nodes).toEqual([domainNodeId('issues')])
    expect(toIssues.directed).toBe(true)
  })

  test('the same answers draw the same scene; a new answer draws a new one', () => {
    expect(projectWorkspace([adminFacts(), issuesFacts()]).key).toBe(scene.key)
    expect(projectWorkspace([adminFacts(), issuesFacts({ changes: LOADING })]).key).not.toBe(
      scene.key,
    )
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
    const map = projectWorkspace([adminFacts(), issuesFacts(), services])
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

describe('each PublicationRelation on a card', () => {
  const cases: Array<[PublicationRelation, string, string]> = [
    [{ kind: 'never-published', registered: false }, 'unpublished', 'muted'],
    [{ kind: 'same-revision', latest: '0.9.1' }, 'published', 'muted'],
    [{ kind: 'ahead', latest: '0.9.1' }, 'ahead', 'node'],
    [{ kind: 'version-taken', latest: '0.9.1' }, 'version taken', 'warning'],
    [{ kind: 'behind', latest: '0.9.1' }, 'behind', 'warning'],
    [{ kind: 'undetermined', reason: 'The local revision is unknown.' }, "can't tell", 'muted'],
  ]
  for (const [relation, label, tone] of cases) {
    test(relation.kind, () => {
      const scene = projectWorkspace([
        issuesFacts({ standing: ready(standing(ISSUES_LOCAL, relation, ISSUES_INDEX)) }),
      ])
      const badge = node(scene, domainNodeId('issues')).badges?.[0]
      expect(badge).toMatchObject({ label, tone, dot: true })
      // the sentence is the title
      expect(badge?.title).toMatch(/\.$/)
    })
  }

  test('a standing still read, or not answered', () => {
    const reading = projectWorkspace([issuesFacts({ standing: LOADING })])
    expect(badges(reading, domainNodeId('issues'))[0]).toBe('reading…')
    const broken = projectWorkspace([
      issuesFacts({ standing: { status: 'error', message: 'socket hang up' } }),
    ])
    expect(node(broken, domainNodeId('issues')).badges?.[0]).toEqual({
      label: "can't tell",
      tone: 'muted',
      title: 'socket hang up',
      dot: true,
    })
  })
})

describe('each Remote status on the map', () => {
  const statuses: Array<[RemoteFailure['status'], string]> = [
    ['signed-out', 'signed out'],
    ['offline', 'offline'],
    ['not-found', 'not found'],
    ['refused', 'refused'],
    ['failed', "can't tell"],
  ]
  for (const [status, words] of statuses) {
    test(status, () => {
      const answer = failure(status, `the registry said ${status}`)
      const facts = issuesFacts({
        changes: ready(answer),
        dependencies: ready({
          domainId: 'issues',
          origin: 'issues.astrale.ai',
          revision: ISSUES_LOCAL.revision,
          dependencies: [
            {
              alias: 'shell',
              origin: 'shell.astrale.ai',
              builtAgainst: ISSUES_LOCAL.dependencies[1]!.revision,
              local: null,
              index: answer,
              carriedBy: [],
            },
          ],
        }),
        compatibility: ready({
          domainId: 'issues',
          origin: 'issues.astrale.ai',
          revision: ISSUES_LOCAL.revision,
          dependencies: [
            {
              origin: 'shell.astrale.ai',
              builtAgainst: ISSUES_LOCAL.dependencies[1]!.revision,
              publications: answer,
              local: null,
            },
          ],
        }),
      })
      const scene = projectWorkspace([facts])
      // the local facts stand: name, version
      expect(node(scene, domainNodeId('issues'))).toMatchObject({
        label: 'Issues',
        sublabel: '0.8.8',
      })
      // a cause of the session's is said as the session's, with what ends it; any other is the
      // Domain's own changes that cannot be judged, in the registry's words
      const card = node(scene, domainNodeId('issues')).badges ?? []
      if (status === 'signed-out' || status === 'offline') {
        expect(card.find((badge) => badge.label === words)?.title).toMatch(/then read again\.$/)
        expect(card.map((badge) => badge.label)).not.toContain('unjudged')
      } else
        expect(card.find((badge) => badge.label === 'unjudged')?.title).toBe(
          `Its changes can't be judged: the registry said ${status}`,
        )
      expect(badges(scene, originNodeId('shell.astrale.ai'))).toEqual([words])
      const link = scene.links.find(
        (candidate) => candidate.id === dependencyLinkId('issues', 'shell'),
      )!
      // no revision built against: the registry that would say its versions did not answer
      expect(link.label).toBe(words)
      expect(link.tone).toBe('muted')
      expect(link.dashed).toBe(true)
    })
  }
})

describe('changes on a card', () => {
  test('the required bump, and the version to declare', () => {
    const scene = projectWorkspace([
      issuesFacts({
        changes: ready(
          ok(
            report({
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
            }),
          ),
        ),
      }),
    ])
    const card = node(scene, domainNodeId('issues')).badges ?? []
    expect(card.map((badge) => badge.label)).toEqual(['behind', 'needs 0.10.0'])
    // the bump is the title's
    expect(card[1]).toEqual({
      label: 'needs 0.10.0',
      tone: 'warning',
      dot: true,
      title:
        'The changes since 0.9.1 require a minor bump. 0.8.8 does not reach it: declare 0.10.0.',
    })
  })

  test('a registry the session refuses is said once, as the panel says it', () => {
    const signedOut = failure('signed-out', 'not signed in')
    const refusedIndex = ready(
      standing(ISSUES_LOCAL, { kind: 'undetermined', reason: 'unread' }, signedOut),
    )
    // its index read refused, the card never says a judgement is running, nor "can't tell"
    const judging = projectWorkspace([issuesFacts({ standing: refusedIndex, changes: LOADING })])
    expect(node(judging, domainNodeId('issues')).badges).toEqual([
      {
        label: 'signed out',
        tone: 'muted',
        dot: true,
        title:
          'Not signed in: the astrale CLI on this machine has no session, so the Studio cannot read the registry. Sign in from a terminal with astrale setup, then read again.',
      },
    ])
    // the judgement refused in turn: still said once
    const judged = projectWorkspace([
      issuesFacts({ standing: refusedIndex, changes: ready(signedOut) }),
    ])
    expect(badges(judged, domainNodeId('issues'))).toEqual(['signed out'])
    // a change report that fails for a reason of the Domain's own keeps saying so
    const own = projectWorkspace([
      issuesFacts({
        standing: refusedIndex,
        changes: ready(failure('failed', 'the platform refuses its sources')),
      }),
    ])
    expect(badges(own, domainNodeId('issues'))).toEqual(['signed out', 'unjudged'])
  })

  test('judging, then folded when never asked for', () => {
    expect(
      badges(projectWorkspace([issuesFacts({ changes: LOADING })]), domainNodeId('issues')),
    ).toContain('judging…')
    const scene = projectWorkspace([unjudged(issuesFacts()), adminFacts()])
    expect(scene.folded).toEqual([
      {
        label: 'Not judged',
        count: 1,
        reason: 'select a Domain to judge its changes and compatibility',
      },
    ])
    const link = scene.links.find(
      (candidate) => candidate.id === dependencyLinkId('issues', 'shell'),
    )!
    // not judged: the line says what it is built against, and no verdict, in no verdict's tone
    expect(link.label).toBe('0.3.0')
    expect(link.tone).toBeUndefined()
    expect(link.dashed).toBe(true)
  })

  test('build problems are said on the card', () => {
    const scene = projectWorkspace([
      adminFacts({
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
      }),
    ])
    // dependencies that keep the Schema unread are its one cause, said once, first
    expect(badges(scene, domainNodeId('admin'))).toEqual(['install needed'])
    // and its unread Schema asks nothing of its own: the Project's install line asks for it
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
    // installed as pinned, a Schema the SDK refuses is said as such
    const refused = projectWorkspace([
      adminFacts({
        local: ready({
          ...ADMIN_LOCAL,
          revision: null,
          revisionError: 'The SDK refused the Schema.',
        }),
      }),
    ])
    expect(
      node(refused, domainNodeId('admin')).badges?.find((badge) => badge.label === 'not admitted')
        ?.title,
    ).toBe('Its Schema is not admitted: The SDK refused the Schema.')
    const unreadable = projectWorkspace([
      adminFacts({ local: { status: 'error', message: 'EACCES' } }),
    ])
    expect(badges(unreadable, domainNodeId('admin'))).toContain('unreadable')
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
    const scene = projectWorkspace(many)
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
      label: "can't tell",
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
    // while the other verdicts are still read, the Kernel's link says nothing
    const reading = projectWorkspace([issuesFacts({ compatibility: LOADING })])
    const labels = Object.fromEntries(reading.links.map((link) => [link.id, link.label]))
    expect(labels[dependencyLinkId('issues', 'kernel')]).toBe('')
    expect(labels[dependencyLinkId('issues', 'shell')]).toBe('0.3.0 · judging…')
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
