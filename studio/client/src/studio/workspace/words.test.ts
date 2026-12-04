import type { PublicationRelation, RemoteFailure } from '@shared/contracts/versions'

import { describe, expect, test } from 'bun:test'

import { LOADING, ready } from './facts'
import {
  ADMIN_BEHIND_SHELL,
  ADMIN_LOCAL,
  ADMIN_ON_ISSUES,
  ADMIN_ON_KERNEL,
  ADMIN_ON_SHELL,
  GROUP_PROPERTIES,
  ISSUES_INDEX,
  ISSUES_LOCAL,
  NOT_FOUND,
  REVISION,
  ROLE_MISSING,
  SHELL_INDEX,
  adminFacts,
  dependencyStanding,
  failure,
  issuesFacts,
  matrix,
  ok,
  okValue,
  readyValue,
  report,
  standing,
  summary,
  verdict,
} from './test-fixtures'
import {
  askState,
  asksOf,
  builtAgainstSentence,
  changeSentence,
  changesByBump,
  differenceSentence,
  domainName,
  environmentsSentence,
  failureWords,
  gitSentence,
  keyText,
  nextVersion,
  pastVersions,
  reasonSentence,
  relationLabel,
  relationNeedsAction,
  relationSentence,
  reportSentences,
  tally,
  tallyLabel,
  tallySentence,
  unsatisfiedSentence,
  unsatisfiedSummary,
  usagesSentence,
  verdictGroups,
  verdictLabel,
  verdictSentence,
} from './words'

const FACTS = { origin: 'issues.astrale.ai', declared: '0.8.8' }

describe('each PublicationRelation reads as a state and a sentence', () => {
  const cases: Array<[PublicationRelation, string, boolean, string]> = [
    [
      { kind: 'never-published', registered: true },
      'unpublished',
      false,
      'Never published: the registry lists issues.astrale.ai, but no Publication of it.',
    ],
    [
      { kind: 'never-published', registered: false },
      'unpublished',
      false,
      'Never published: the registry has no Domain issues.astrale.ai this session can read. It is absent, or this session may not read it.',
    ],
    [
      { kind: 'same-revision', latest: '0.9.1' },
      'published',
      false,
      'Same revision as the latest Publication, 0.9.1: these sources carry the Schema it published.',
    ],
    [
      { kind: 'ahead', latest: '0.8.7' },
      'ahead',
      false,
      'Ahead: 0.8.8 is above the latest Publication, 0.8.7, whose Schema revision differs.',
    ],
    [
      { kind: 'version-taken', latest: '0.9.1' },
      'version taken',
      true,
      'Version taken: 0.8.8 is already published under another Schema revision. Raise the version before publishing.',
    ],
    [
      { kind: 'behind', latest: '0.9.1' },
      'behind',
      true,
      'Behind: 0.8.8 is below the latest Publication, 0.9.1, whose Schema revision differs from these sources.',
    ],
    [
      {
        kind: 'undetermined',
        reason: 'The registry index could not be read: No default identity.',
      },
      "can't tell",
      false,
      "Can't tell where it stands. The registry index could not be read: No default identity.",
    ],
  ]
  for (const [relation, label, needsAction, sentence] of cases) {
    test(`${relation.kind}${'registered' in relation ? ` (registered: ${relation.registered})` : ''}`, () => {
      expect(relationLabel(relation)).toBe(label)
      expect(relationNeedsAction(relation)).toBe(needsAction)
      expect(relationSentence(relation, FACTS)).toBe(sentence)
    })
  }

  test('a Domain whose origin and version are unread is still named', () => {
    expect(
      relationSentence({ kind: 'behind', latest: '1.0.0' }, { origin: null, declared: null }),
    ).toBe(
      'Behind: its version is below the latest Publication, 1.0.0, whose Schema revision differs from these sources.',
    )
  })
})

describe('each Remote status says what happened and what to do', () => {
  const statuses: Array<[RemoteFailure['status'], string, string]> = [
    [
      'signed-out',
      'Not signed in: the astrale CLI on this machine has no session, so the Studio cannot read the Publications of shell.astrale.ai.',
      'Sign in from a terminal with astrale setup, then read again.',
    ],
    [
      'offline',
      'The registry could not be reached for the Publications of shell.astrale.ai.',
      'Check the connection, then read again.',
    ],
    [
      'not-found',
      'The registry has nothing readable for the Publications of shell.astrale.ai.',
      'It is absent, or this session may not read it.',
    ],
    [
      'refused',
      'The registry refused to answer the Publications of shell.astrale.ai.',
      'Its reason is below.',
    ],
    [
      'failed',
      'No usable answer for the Publications of shell.astrale.ai.',
      'The reason is below; read again once it is fixed.',
    ],
  ]
  for (const [status, headline, remedy] of statuses) {
    test(status, () => {
      expect(failureWords(failure(status), 'the Publications of shell.astrale.ai')).toEqual({
        headline,
        remedy,
        // signing in is one command, said apart so it can be copied
        ...(status === 'signed-out' ? { command: 'astrale setup' } : {}),
      })
    })
  }
})

describe('names and Keys', () => {
  test('a Domain is named by its origin', () => {
    expect(domainName('shell.astrale.ai')).toBe('Shell')
    expect(domainName('ai-gateway.astrale.ai')).toBe('AI Gateway')
    expect(domainName('repo-drive.demo.astrale.ai')).toBe('Repo Drive')
    expect(domainName('crm.studio-demo.astrale.ai')).toBe('CRM')
    expect(domainName('compact-qa-20261124-bd02.astrale.test')).toBe('Compact QA 20261124 Bd02')
  })

  test('a Key says its origin only away from home', () => {
    expect(keyText('shell.astrale.ai:class.Group.property.directory', 'admin.astrale.ai')).toBe(
      'property directory of Group (shell)',
    )
    expect(keyText('admin.astrale.ai:class.Domain.method.grantAccess', 'admin.astrale.ai')).toBe(
      'method grantAccess of Domain',
    )
    expect(keyText('kernel.astrale.ai:core.root', 'admin.astrale.ai')).toBe(
      'core Node root (kernel)',
    )
    expect(keyText('issues.astrale.ai')).toBe('issues.astrale.ai')
  })
})

describe('local facts in sentences', () => {
  test('git provenance', () => {
    expect(gitSentence(null)).toBe(
      'Not in a git repository with a commit: a Publish records no commit, and needs --allow-dirty.',
    )
    expect(gitSentence({ commit: '1f8e2c52aa', dirty: true })).toBe(
      'At commit 1f8e2c5, with uncommitted changes: a Publish records the tree as dirty, and needs --allow-dirty.',
    )
    expect(gitSentence({ commit: '1f8e2c52aa', dirty: false })).toBe(
      'At commit 1f8e2c5, with a clean working tree.',
    )
  })

  test('Environments', () => {
    expect(environmentsSentence({ declared: false, environments: [], complete: true })).toBe(
      'The Project declares no Environments: it cannot publish until astrale.config.ts declares one.',
    )
    expect(
      environmentsSentence({
        declared: true,
        environments: [{ name: 'development' }, { name: 'production' }],
        complete: false,
      }),
    ).toBe(
      'Publishes to development or production. Some entries are not statically readable, so it may declare more.',
    )
  })
})

describe('the change report in sentences', () => {
  test('nothing compared: accepted', () => {
    expect(reportSentences(report())).toEqual([
      'No stable version up to 0.8.8 is published, so nothing is compared: 0.8.8 is accepted.',
    ])
  })

  test('an unregistered origin accepts any version', () => {
    expect(reportSentences(report({ registry: 'unregistered' }))).toEqual([
      'No Domain issues.astrale.ai is readable in the registry, so nothing is compared: any version is accepted.',
    ])
  })

  test('a refused version names the one to declare, with the 0.x rule', () => {
    const refused = report({
      declared: '0.9.2',
      baseline: '0.9.1',
      level: 'major',
      effective: 'minor',
      minimum: '0.10.0-0',
      next: '0.10.0',
      accepted: false,
      changes: [
        {
          subject: 'issues.astrale.ai:class.Issue.property.priority',
          facet: 'property.required',
          state: 'changed',
          bump: 'major',
          reason: 'unsatisfied-requirement',
          detail: 'optional → required',
        },
        {
          subject: 'issues.astrale.ai:class.Label',
          facet: 'class.reference',
          state: 'added',
          bump: 'minor',
          reason: 'addition',
        },
      ],
    })
    expect(reportSentences(refused)).toEqual([
      '2 changes since 0.9.1.',
      'They require a major bump; under the 0.x rule that is a minor bump.',
      '0.9.2 does not reach it: declare 0.10.0 in package.json. The smallest version the changes admit is 0.10.0-0.',
    ])
    expect(nextVersion(refused)).toBe('0.10.0')
    expect(changesByBump(refused.changes).map((group) => group.bump)).toEqual(['major', 'minor'])
    expect(changeSentence(refused.changes[0]!, 'issues.astrale.ai')).toBe(
      'Property priority of Issue changed whether it is required (optional → required).',
    )
    expect(changeSentence(refused.changes[1]!, 'issues.astrale.ai')).toBe('Class Label was added.')
  })

  test('a published version is informational', () => {
    expect(reportSentences(report({ published: true, baseline: '0.8.8', level: 'patch' }))).toEqual(
      [
        '0.8.8 already names a Publication: this report is informational, and publishing it again tags no new version.',
        'Nothing changed since 0.8.8.',
        'They require a patch.',
      ],
    )
  })

  test('every reason the server gives is a sentence', () => {
    for (const reason of [
      'unsatisfied-requirement',
      'addition',
      'other-change',
      'equivalent-schema',
      'code-only',
    ] as const)
      expect(reasonSentence(reason)).toMatch(/requires a (major bump|minor bump|patch)\.$/)
  })
})

describe('dependency compatibility in sentences', () => {
  test('the revision built against, and which Publications carry it', () => {
    expect(
      builtAgainstSentence(
        dependencyStanding('shell', 'shell.astrale.ai', REVISION.shell030, SHELL_INDEX),
      ),
    ).toBe('Built against shell.astrale.ai 0.3.0 (revision a51bf60f).')
    expect(
      builtAgainstSentence(
        dependencyStanding('issues', 'issues.astrale.ai', REVISION.issues, ISSUES_INDEX, {
          domainId: 'issues',
          revision: REVISION.issues,
          atBuiltAgainst: true,
        }),
      ),
    ).toBe(
      'Built against issues.astrale.ai revision ce5f0919, which no Publication carries. The Project copy is at that revision.',
    )
    expect(
      builtAgainstSentence(
        dependencyStanding('shell', 'shell.astrale.ai', REVISION.shell030, NOT_FOUND),
      ),
    ).toBe('Built against shell.astrale.ai revision a51bf60f.')
    // the registry carries nothing of the Kernel: only the revision is said
    expect(
      builtAgainstSentence(
        dependencyStanding('kernel', 'kernel.astrale.ai', REVISION.kernel, null),
      ),
    ).toBe('Built against kernel.astrale.ai revision 29b082a7.')
  })

  test('a tally counts the versions above the one built against; the Domain is past the rest', () => {
    // built against 0.3.0: 0.4.0 alone is newer, and it holds; 0.1.1 and 0.1.0 break, and are past
    const counts = tally(ADMIN_ON_SHELL)!
    expect(counts).toEqual({
      scope: 'newer',
      holds: 1,
      breaks: 0,
      unknown: 0,
      total: 1,
      breaking: [],
      newest: '0.4.0',
      past: ['0.1.1', '0.1.0'],
      listed: 6,
    })
    expect(tallyLabel(counts)).toBe('holds on the newer one')
    expect(tallySentence(counts, 'Admin', 'shell.astrale.ai')).toBe(
      'Admin holds against the one Publication of shell.astrale.ai newer than the one it is built against. Admin is past 0.1.1 and 0.1.0, which no longer hold.',
    )
    expect([...pastVersions(ADMIN_ON_SHELL)]).toEqual(['0.2.1', '0.2.0', '0.1.1', '0.1.0'])
    expect(tally(ADMIN_ON_KERNEL)).toBeUndefined()
  })

  test('a newer version that breaks is what a tally says', () => {
    // built against 0.1.1: 0.4.0, 0.3.0 and 0.2.1 are newer, and 0.4.0 breaks
    const counts = tally(ADMIN_BEHIND_SHELL)!
    expect(counts).toMatchObject({
      scope: 'newer',
      holds: 2,
      breaks: 1,
      total: 3,
      breaking: ['0.4.0'],
      past: ['0.1.0'],
    })
    expect(tallyLabel(counts)).toBe('breaks on 1 of 3 newer')
    expect(tallySentence(counts, 'Admin', 'shell.astrale.ai')).toBe(
      'Admin holds against 2 of the 3 Publications of shell.astrale.ai newer than the one it is built against. 0.4.0 breaks it. Admin is past 0.1.0, which no longer holds.',
    )
    expect([...pastVersions(ADMIN_BEHIND_SHELL)]).toEqual(['0.1.0'])
  })

  test('built against the newest version, nothing is newer', () => {
    const counts = tally({ ...ADMIN_ON_SHELL, builtAgainst: REVISION.shell040 })!
    expect(counts).toMatchObject({ scope: 'newer', total: 0, breaks: 0, past: ['0.1.1', '0.1.0'] })
    expect(tallyLabel(counts)).toBe('the newest')
    expect(tallySentence(counts, 'Admin', 'shell.astrale.ai')).toBe(
      'Admin is built against the newest Publication of shell.astrale.ai. Admin is past 0.1.1 and 0.1.0, which no longer hold.',
    )
  })

  test('built against a revision no Publication carries, the newest version alone is counted', () => {
    // nothing places the Domain among the versions: the one a new binding would choose is judged
    const counts = tally(ADMIN_ON_ISSUES)!
    expect(counts).toMatchObject({
      scope: 'newest',
      holds: 1,
      total: 1,
      newest: '0.9.1',
      listed: 3,
    })
    expect(tallyLabel(counts)).toBe('holds on the newest')
    const unplaced = tally({ ...ADMIN_ON_SHELL, builtAgainst: REVISION.issues })!
    expect(unplaced).toMatchObject({ scope: 'newest', breaks: 0, past: ['0.1.1', '0.1.0'] })
    expect(tallySentence(unplaced, 'Admin', 'shell.astrale.ai')).toBe(
      'No Publication of shell.astrale.ai carries the revision Admin is built against, so only the newest, 0.4.0, is judged for it. Admin holds against it. Of the other versions, 0.1.1 and 0.1.0 do not hold.',
    )
    const breaking = tally({ ...ADMIN_BEHIND_SHELL, builtAgainst: REVISION.issues })!
    expect(tallyLabel(breaking)).toBe('breaks on the newest')
    // a yanked version is never the one a new binding takes
    const [newest, ...rest] = okValue(ADMIN_BEHIND_SHELL.publications!)
    const yanked = tally({
      ...ADMIN_BEHIND_SHELL,
      builtAgainst: REVISION.issues,
      publications: ok([{ ...newest!, yanked: true }, ...rest]),
    })!
    expect(yanked).toMatchObject({ newest: '0.3.0', breaks: 0 })
    expect(tally({ ...ADMIN_ON_SHELL, publications: ok([]) })).toMatchObject({ listed: 0 })
    expect(tallyLabel(tally({ ...ADMIN_ON_SHELL, publications: ok([]) })!)).toBe('no Publications')
  })

  test('a verdict that could not be read is counted apart', () => {
    const [newest, ...rest] = okValue(ADMIN_BEHIND_SHELL.publications!)
    const counts = tally({
      ...ADMIN_BEHIND_SHELL,
      publications: ok([{ ...newest!, verdict: failure('failed', 'compare crashed') }, ...rest]),
    })!
    expect(tallyLabel(counts)).toBe("holds on 2 of 3 newer; 1 can't tell")
    expect(tallySentence(counts, 'Admin', 'shell.astrale.ai')).toBe(
      'Admin holds against 2 of the 3 Publications of shell.astrale.ai newer than the one it is built against. 1 verdict could not be read. Admin is past 0.1.0, which no longer holds.',
    )
  })

  test('versions of one revision share one verdict, shown once', () => {
    const groups = verdictGroups(ADMIN_ON_SHELL)!
    expect(groups.map((group) => group.versions)).toEqual([
      ['0.4.0'],
      ['0.3.0'],
      ['0.2.1', '0.2.0'],
      ['0.1.1'],
      ['0.1.0'],
    ])
    expect(groups[2]!.yanked).toEqual(['0.2.0'])
    expect(verdictGroups(ADMIN_ON_KERNEL)).toBeUndefined()
  })

  test('verdicts read as labels and sentences', () => {
    const [v040, v030, v021, v011] = verdictGroups(ADMIN_ON_SHELL)!.map((group) =>
      group.verdict.status === 'ok' ? group.verdict.value : undefined,
    ) as [
      ReturnType<typeof verdict>,
      ReturnType<typeof verdict>,
      ReturnType<typeof verdict>,
      ReturnType<typeof verdict>,
    ]
    expect(verdictLabel(v040)).toBe('compatible')
    expect(verdictLabel(v030)).toBe('equivalent')
    expect(verdictLabel(v011)).toBe('breaks 2 requirements')
    expect(verdictSentence(v040, 'Admin')).toBe(
      'Admin still holds against 0.4.0: every requirement is satisfied.',
    )
    expect(verdictSentence(v030, 'Admin')).toBe('0.3.0 means exactly what Admin was built against.')
    expect(verdictSentence(v021, 'Admin', ['0.2.1', '0.2.0'])).toBe(
      'Admin still holds against 0.2.1 and 0.2.0: every requirement is satisfied.',
    )
    expect(verdictSentence(v011, 'Admin')).toBe(
      'Admin does not hold against 0.1.1: 2 requirements are unsatisfied.',
    )
    expect(unsatisfiedSummary(v011.unsatisfied)).toBe('2 Classes')
  })

  test('each broken requirement, and where it is used', () => {
    expect(unsatisfiedSentence(GROUP_PROPERTIES, 'Shell 0.1.1', 'admin.astrale.ai')).toBe(
      'Class Group (shell) differs in Shell 0.1.1: its properties.',
    )
    expect(unsatisfiedSentence(ROLE_MISSING, 'Shell 0.1.1', 'admin.astrale.ai')).toBe(
      'Class Role (shell) is missing from Shell 0.1.1.',
    )
    expect(usagesSentence(GROUP_PROPERTIES.usages, 'admin.astrale.ai')).toBe(
      'Required by method grantAccess of Domain as a value type; by method revokeAccess of Domain as a value type; and 1 more.',
    )
    expect(usagesSentence(ROLE_MISSING.usages, 'admin.astrale.ai')).toBe(
      'Required by method grantAccess of Domain as a value type.',
    )
    expect(differenceSentence(GROUP_PROPERTIES.differences[0]!, 'admin.astrale.ai')).toBe(
      'Property icon of Iconable (kernel) is required, and absent.',
    )
  })
})

describe('what asks for action', () => {
  test('the Project as it was read', () => {
    // Admin asks nothing: its Project declares no Environment, so its unjudged changes ask
    // nothing, and the versions of Shell that break are below the one it is built against
    const asks = asksOf([adminFacts(), issuesFacts()])
    expect(asks).toEqual([
      {
        key: 'behind:',
        state: 'behind',
        tone: 'warning',
        domains: [
          {
            domainId: 'issues',
            origin: 'issues.astrale.ai',
            name: 'Issues',
            detail: 'behind 0.9.1',
          },
        ],
        sentence: 'Declares a version below the latest Publication: 0.8.8 against 0.9.1.',
        remedy: 'Raise the version before publishing.',
        readAgain: false,
      },
    ])
    // one Domain's closed row reads its own words
    expect(askState(asks[0]!)).toBe('behind 0.9.1')
  })

  test('a dependency version that breaks asks for action only above the one built against', () => {
    const against = (dependency: typeof ADMIN_BEHIND_SHELL) =>
      asksOf([adminFacts({ compatibility: ready(matrix(ADMIN_LOCAL, [dependency])) })]).map(
        (ask) => [ask.state, askState(ask), ask.sentence],
      )
    expect(against(ADMIN_ON_SHELL)).toEqual([])
    expect(against(ADMIN_BEHIND_SHELL)).toEqual([
      [
        'breaks on Shell',
        'breaks on 1 newer Shell',
        'Does not hold against 1 newer version of Shell.',
      ],
    ])
    // built against a revision no Publication carries: the newest version stands for them
    expect(against({ ...ADMIN_BEHIND_SHELL, builtAgainst: REVISION.issues })).toEqual([
      [
        'breaks on Shell',
        'breaks on the newest Shell',
        'Does not hold against the newest version of Shell.',
      ],
    ])
  })

  test('signed out is one quiet ask, first, for every Domain it leaves unjudged', () => {
    const signedOut = failure('signed-out', 'No default identity.', 'NO_IDENTITY')
    const unread = ready(
      standing(
        readyValue(issuesFacts().local),
        { kind: 'undetermined', reason: 'signed out' },
        signedOut,
      ),
    )
    const judging = { standing: unread, changes: ready(signedOut), compatibility: LOADING }
    const asks = asksOf([
      adminFacts(judging),
      issuesFacts(judging),
      // still judging its changes: where it stands went unread for the same cause
      issuesFacts({
        summary: summary('shell', 'shell.astrale.ai'),
        local: LOADING,
        standing: unread,
        changes: LOADING,
      }),
    ])
    // no Domain repeats it
    expect(asks).toHaveLength(1)
    const [ask] = asks
    expect(ask).toMatchObject({
      key: 'session:signed-out',
      state: 'signed out',
      tone: 'muted',
      command: 'astrale setup',
      readAgain: true,
    })
    expect(ask!.domains.map((domain) => domain.domainId)).toEqual(['admin', 'issues', 'shell'])
    expect(askState(ask!)).toBe('signed out')
  })

  test("Domains that share a cause share one ask; the reason is the ask's only when shared", () => {
    const refused = (id: string, message: string) =>
      issuesFacts({
        summary: summary(id, `${id}.test`),
        local: ready({ ...ISSUES_LOCAL, domainId: id, origin: `${id}.test` }),
        standing: LOADING,
        changes: ready(failure('refused', message, 'REGISTRY_ACCESS_DENIED')),
        compatibility: LOADING,
      })
    const shared = asksOf([refused('ops', 'Denied.\nmore'), refused('crm', 'Denied.')])
    expect(shared).toHaveLength(1)
    expect(shared[0]).toMatchObject({
      key: 'unjudged:refused:REGISTRY_ACCESS_DENIED',
      state: 'registry refused',
      reason: 'Denied.',
      code: 'REGISTRY_ACCESS_DENIED',
      readAgain: true,
    })
    expect(shared[0]!.domains).toEqual([
      { domainId: 'ops', origin: 'ops.test', name: 'Ops' },
      { domainId: 'crm', origin: 'crm.test', name: 'CRM' },
    ])
    expect(askState(shared[0]!)).toBe('registry refused')

    // one code, two reasons: each Domain keeps its own
    const apart = asksOf([refused('ops', 'Denied to ops.'), refused('crm', 'Denied to crm.')])
    expect(apart).toHaveLength(1)
    expect(apart[0]!.reason).toBeUndefined()
    expect(apart[0]!.domains.map((domain) => domain.reason)).toEqual([
      'Denied to ops.',
      'Denied to crm.',
    ])
  })

  test('out of reach is said once; a Domain keeps what is its own to say', () => {
    const offline = failure('offline', 'fetch failed', 'NETWORK')
    const asks = asksOf([
      issuesFacts({ changes: ready(offline) }),
      issuesFacts({
        summary: summary('ops', 'ops.test'),
        local: ready({ ...ISSUES_LOCAL, domainId: 'ops', origin: 'ops.test' }),
        standing: LOADING,
        changes: ready(failure('failed', 'spawn ENOEXEC\nat spawn')),
        compatibility: LOADING,
      }),
      adminFacts({ compatibility: LOADING }),
    ])
    expect(asks.map((ask) => [ask.key, askState(ask), ask.domains.map((d) => d.domainId)])).toEqual(
      [
        ['session:offline', 'registry unreachable', ['issues']],
        ['behind:', 'behind 0.9.1', ['issues']],
        // the platform's own reason, its first line; Admin declares no Environment and asks nothing
        ['unjudged:failed:spawn ENOEXEC', "can't judge", ['ops']],
      ],
    )
    expect(asks[2]!.reason).toBe('spawn ENOEXEC')
  })

  test("a taken version and one below its changes' bump", () => {
    const facts = issuesFacts({
      standing: ready({
        ...readyValue(issuesFacts().standing),
        relation: { kind: 'version-taken', latest: '0.9.1' },
      }),
      changes: ready(
        ok(report({ baseline: '0.9.1', accepted: false, next: '0.10.0', level: 'minor' })),
      ),
    })
    expect(asksOf([facts]).map((ask) => [askState(ask), ask.sentence, ask.remedy])).toEqual([
      [
        '0.8.8 taken',
        'Declares 0.8.8, already published under another Schema revision.',
        'Raise the version before publishing.',
      ],
      ['needs 0.10.0', 'Declares 0.8.8, below the bump its changes require.', 'Declare 0.10.0.'],
    ])
  })
})
