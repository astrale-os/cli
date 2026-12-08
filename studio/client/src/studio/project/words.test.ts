import { describe, expect, test } from 'bun:test'

import { LOADING, ready } from './facts'
import {
  ADMIN_BEHIND_SHELL,
  ADMIN_ON_ISSUES,
  ADMIN_ON_KERNEL,
  ADMIN_ON_SHELL,
  REVISION,
  adminFacts,
  failure,
  issuesFacts,
  ok,
  okValue,
  readyValue,
  report,
  standing,
  summary,
} from './test-fixtures'
import {
  asksOf,
  domainName,
  gitSentence,
  keyWords,
  nextVersion,
  relationSentence,
  tally,
  tallyLabel,
} from './words'

describe('names and sentences', () => {
  test('a Domain is named by its origin', () => {
    expect(domainName('shell.astrale.ai')).toBe('Shell')
    expect(domainName('ai-gateway.astrale.ai')).toBe('AI Gateway')
    expect(domainName('repo-drive.demo.astrale.ai')).toBe('Repo Drive')
    expect(domainName('crm.studio-demo.astrale.ai')).toBe('CRM')
    expect(domainName('compact-qa-20261124-bd02.astrale.test')).toBe('Compact QA 20261124 Bd02')
  })

  test('a Key is named by its kind, its origin kept apart', () => {
    expect(keyWords('kernel.astrale.ai:core.root')).toEqual({
      noun: 'core Node',
      name: 'root',
      origin: 'kernel.astrale.ai',
    })
  })

  test('a Domain behind the latest Publication is named, its version read or not', () => {
    const behind = { kind: 'behind', latest: '0.9.1' } as const
    expect(relationSentence(behind, { origin: 'issues.astrale.ai', declared: '0.8.8' })).toBe(
      'Behind: 0.8.8 is below the latest Publication, 0.9.1, whose Schema revision differs from these sources.',
    )
    expect(relationSentence(behind, { origin: null, declared: null })).toBe(
      'Behind: its version is below the latest Publication, 0.9.1, whose Schema revision differs from these sources.',
    )
  })

  test('a Publish from outside git, or from a dirty tree, needs --allow-dirty', () => {
    expect(gitSentence(null)).toBe(
      'Not in a git repository with a commit: a Publish records no commit, and needs --allow-dirty.',
    )
    expect(gitSentence({ commit: '1f8e2c52aa', dirty: true })).toBe(
      'At commit 1f8e2c5, with uncommitted changes: a Publish records the tree as dirty, and needs --allow-dirty.',
    )
  })

  test('a refused version names the one to declare; an accepted one names none', () => {
    const refused = { accepted: false, minimum: '0.10.0-0', next: '0.10.0' }
    expect(nextVersion(report(refused))).toBe('0.10.0')
    expect(nextVersion(report({ ...refused, next: undefined }))).toBe('0.10.0-0')
    expect(nextVersion(report({ ...refused, accepted: true }))).toBeUndefined()
  })
})

describe('a dependency’s compatibility, counted', () => {
  const [newest, ...rest] = okValue(ADMIN_BEHIND_SHELL.publications!)
  const unplaced = { ...ADMIN_BEHIND_SHELL, builtAgainst: REVISION.issues }
  const cases: Array<
    [string, typeof ADMIN_ON_SHELL, Partial<NonNullable<ReturnType<typeof tally>>>, string]
  > = [
    // built against 0.3.0: 0.4.0 alone is newer, and holds; 0.1.1 and 0.1.0 break, and are past
    [
      'the versions above the one built against; the Domain is past the rest',
      ADMIN_ON_SHELL,
      { scope: 'newer', holds: 1, breaks: 0, total: 1, past: ['0.1.1', '0.1.0'], listed: 6 },
      'holds on the newer one',
    ],
    // built against 0.1.1: 0.4.0, 0.3.0 and 0.2.1 are newer, and 0.4.0 breaks
    [
      'a newer version that breaks',
      ADMIN_BEHIND_SHELL,
      { scope: 'newer', holds: 2, breaks: 1, total: 3, breaking: ['0.4.0'], past: ['0.1.0'] },
      'breaks on 1 of 3 newer',
    ],
    [
      'built against the newest version, nothing is newer',
      { ...ADMIN_ON_SHELL, builtAgainst: REVISION.shell040 },
      { scope: 'newer', total: 0 },
      'the newest',
    ],
    // nothing places the Domain among the versions: the one a new binding would choose is judged
    [
      'built against a revision no Publication carries, the newest alone',
      ADMIN_ON_ISSUES,
      { scope: 'newest', holds: 1, total: 1, newest: '0.9.1' },
      'holds on the newest',
    ],
    ['the newest, breaking', unplaced, { scope: 'newest', breaks: 1 }, 'breaks on the newest'],
    [
      'a yanked version is never the one a new binding takes',
      { ...unplaced, publications: ok([{ ...newest!, yanked: true }, ...rest]) },
      { newest: '0.3.0', breaks: 0 },
      'holds on the newest',
    ],
    [
      'a verdict that could not be read is counted apart',
      {
        ...ADMIN_BEHIND_SHELL,
        publications: ok([{ ...newest!, verdict: failure('failed', 'compare crashed') }, ...rest]),
      },
      { unknown: 1 },
      'holds on 2 of 3 newer; 1 can’t tell',
    ],
    [
      'no Publications',
      { ...ADMIN_ON_SHELL, publications: ok([]) },
      { listed: 0 },
      'no Publications',
    ],
  ]
  test.each(cases)('%s', (_name, dependency, counts, label) => {
    const counted = tally(dependency)!
    expect(counted).toMatchObject(counts)
    expect(tallyLabel(counted)).toBe(label)
  })

  test('a dependency the registry carries nothing of is not counted', () => {
    expect(tally(ADMIN_ON_KERNEL)).toBeUndefined()
  })
})

test('a session cause is one quiet ask, signed out before offline, for every Domain it leaves unjudged', () => {
  const signedOut = failure('signed-out', 'No default identity.', 'NO_IDENTITY')
  const unread = ready(
    standing(readyValue(issuesFacts().local), { kind: 'undetermined', reason: 'u' }, signedOut),
  )
  const asks = asksOf([
    issuesFacts({ changes: ready(failure('offline', 'fetch failed', 'NETWORK')) }),
    adminFacts({ standing: unread, changes: ready(signedOut), compatibility: LOADING }),
    // still judging its changes: where it stands went unread for the same cause
    issuesFacts({
      summary: summary('shell', 'shell.astrale.ai'),
      local: LOADING,
      standing: unread,
      changes: LOADING,
    }),
  ]).filter((ask) => ask.key.startsWith('session:'))
  expect(
    asks.map((ask) => [ask.key, ask.tone, ask.domains.map((domain) => domain.domainId)]),
  ).toEqual([
    ['session:signed-out', 'muted', ['admin', 'shell']],
    ['session:offline', 'muted', ['issues']],
  ])
  expect(asks[0]).toMatchObject({ command: 'astrale setup', readAgain: true })
})
