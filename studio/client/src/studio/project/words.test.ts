import type { PublicationRelation, RemoteFailure } from '@shared/contracts/versions'

import { describe, expect, test } from 'bun:test'

import { LOADING, ready } from './facts'
import {
  ADMIN_BEHIND_SHELL,
  ADMIN_LOCAL,
  ADMIN_ON_ISSUES,
  ADMIN_ON_KERNEL,
  ADMIN_ON_SHELL,
  ISSUES_LOCAL,
  REVISION,
  adminFacts,
  failure,
  issuesFacts,
  matrix,
  ok,
  okValue,
  readyValue,
  report,
  standing,
  summary,
} from './test-fixtures'
import {
  askState,
  asksOf,
  changeSentence,
  domainName,
  failureWords,
  gitSentence,
  keyText,
  nextVersion,
  relationLabel,
  relationNeedsAction,
  relationSentence,
  tally,
  tallyLabel,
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
      'can’t tell',
      false,
      'Can’t tell where it stands. The registry index could not be read: No default identity.',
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
})

describe('the change report in sentences', () => {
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
    expect(nextVersion(refused)).toBe('0.10.0')
    expect(changeSentence(refused.changes[0]!, 'issues.astrale.ai')).toBe(
      'Property priority of Issue changed whether it is required (optional → required).',
    )
    expect(changeSentence(refused.changes[1]!, 'issues.astrale.ai')).toBe('Class Label was added.')
  })
})

describe('dependency compatibility in sentences', () => {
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
  })

  test('built against the newest version, nothing is newer', () => {
    const counts = tally({ ...ADMIN_ON_SHELL, builtAgainst: REVISION.shell040 })!
    expect(counts).toMatchObject({ scope: 'newer', total: 0, breaks: 0, past: ['0.1.1', '0.1.0'] })
    expect(tallyLabel(counts)).toBe('the newest')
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
    expect(tallyLabel(counts)).toBe('holds on 2 of 3 newer; 1 can’t tell')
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
        ['unjudged:failed:spawn ENOEXEC', 'can’t judge', ['ops']],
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
