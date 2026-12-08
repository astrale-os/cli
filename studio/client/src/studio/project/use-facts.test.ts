import { describe, expect, test } from 'bun:test'

import { ADMIN_LOCAL, ISSUES_LOCAL, summary } from './test-fixtures'
import { EAGER_JUDGE_LIMIT, judgedDomains, sourceMark } from './use-facts'

describe('sourceMark', () => {
  test('names what an answer depends on, so an edit on disk is a new question', () => {
    expect(sourceMark(undefined)).toBe('unread')
    const marks = [
      ISSUES_LOCAL,
      { ...ISSUES_LOCAL, git: { commit: 'abc123', dirty: false } },
      { ...ISSUES_LOCAL, git: { commit: 'abc123', dirty: true } },
      { ...ISSUES_LOCAL, revision: null },
      { ...ISSUES_LOCAL, declared: null },
      { ...ISSUES_LOCAL, declared: '0.8.9' },
      {
        ...ISSUES_LOCAL,
        dependencies: [{ ...ISSUES_LOCAL.dependencies[0]!, revision: 'sha256:other' as const }],
      },
    ].map(sourceMark)
    expect(new Set(marks).size).toBe(marks.length)
  })
})

describe('judgedDomains', () => {
  const small = [summary('admin', 'admin.astrale.ai'), summary('issues', 'issues.astrale.ai')]
  const large = Array.from({ length: EAGER_JUDGE_LIMIT + 1 }, (_, index) =>
    index === 0
      ? summary('admin', 'admin.astrale.ai')
      : index === 1
        ? summary('issues', 'issues.astrale.ai')
        : summary(`d${index}`, `d${index}.astrale.ai`),
  )
  const locals = [ADMIN_LOCAL, ISSUES_LOCAL]

  test('a small workspace has every Domain judged', () => {
    expect([...judgedDomains(small, locals, undefined, false)]).toEqual(['admin', 'issues'])
  })

  test('a large workspace judges only what the reader asks about', () => {
    expect(judgedDomains(large, locals, undefined, false).size).toBe(0)
    expect([
      ...judgedDomains(large, locals, { kind: 'domain', domainId: 'issues' }, false),
    ]).toEqual(['issues'])
    expect([
      ...judgedDomains(
        large,
        locals,
        { kind: 'dependency', domainId: 'admin', alias: 'shell' },
        false,
      ),
    ]).toEqual(['admin'])
  })

  test('selecting a Domain outside the workspace judges every dependent', () => {
    expect([
      ...judgedDomains(large, locals, { kind: 'origin', origin: 'shell.astrale.ai' }, false),
    ]).toEqual(['admin', 'issues'])
    expect([
      ...judgedDomains(large, locals, { kind: 'origin', origin: 'issues.astrale.ai' }, false),
    ]).toEqual(['admin'])
    expect(
      judgedDomains(large, undefined, { kind: 'origin', origin: 'shell.astrale.ai' }, false).size,
    ).toBe(0)
  })

  test('asking for everything judges every Domain', () => {
    expect(judgedDomains(large, locals, undefined, true).size).toBe(large.length)
  })
})
