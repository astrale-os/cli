import { describe, expect, test } from 'bun:test'

import type { InstallCause } from '../install-causes'
import type { RequestGuards } from '../reasons'

import { INSTALL_CAUSES } from '../install-causes'
import { ADDRESS_NOT_PUBLIC_HINT, CAUSE_WORDING, schemaRefusal } from '../reasons'

const CAUSES = Object.keys(INSTALL_CAUSES) as InstallCause[]
const revision = (digit: string) => `sha256:${digit.repeat(64)}`

/** Every member any wording reads, so that a cause has the details of every other at hand. */
const EVERYTHING = {
  phase: 'guard',
  origin: 'crm.test',
  dependency: 'mail.test',
  expected: revision('1'),
  actual: revision('2'),
  deployment: 'dep-1',
  issue: 'issuer-changed',
  installedIssuer: 'https://old.test',
  replacementIssuer: 'https://new.test',
  inFlight: 8,
  denials: [
    {
      kind: 'create',
      edges: [{ class: 'kernel.astrale.ai:class.extends_with', target: 'crm.test:core.editor' }],
    },
  ],
  dependents: [{ path: ['crm.test', 'mail.test'] }],
  breaches: [
    { edge: 'crm.test:class.about', endpoint: 'source', purgeable: 'crm.test:class.Draft' },
  ],
  concerns: [{ key: 'crm.test:core.notice', at: 'title', rule: 'REQUIRED' }],
}
const GUARDS: RequestGuards = { revisions: [revision('1')], releases: [revision('1')] }

/** What a person reads of a refusal: its facts, then its hint. */
function words(code: string, details: unknown, guards: RequestGuards | undefined): string {
  const { facts, hint } = schemaRefusal(code, details, guards)
  return [...facts, ...(hint === undefined ? [] : [hint])].join('\n')
}

/** Sentences written for one cause, by the cause they were written for. */
const WRITTEN_FOR: readonly (readonly [string, InstallCause])[] = [
  ['installed and ready', 'DEPENDENCY_NOT_INSTALLED'],
  ['depend on each other in a cycle', 'DEPENDENCY_CYCLE'],
  ['changed on this Instance since this install was planned', 'REVISION_NOT_EXPECTED'],
  ['serves another release than the one this install was planned from', 'RELEASE_NOT_EXPECTED'],
  ['Another schema change was activated first', 'CHANGED_MEANWHILE'],
  ['installed issuer:', 'ISSUER_CHANGED'],
  ['--allow-issuer-change', 'ISSUER_CHANGED'],
  ['replaced issuers in flight', 'TOO_MANY_ISSUERS'],
  ['Uninstall its dependents first', 'DEPENDENTS_PRESENT'],
  ['dependent:', 'DEPENDENTS_PRESENT'],
  ['that a purge of', 'PURGEABLE_MINIMUM'],
  ['denied:', 'REQUIREMENTS_UNSATISFIED'],
  ['Root may do this', 'REQUIREMENTS_UNSATISFIED'],
  [ADDRESS_NOT_PUBLIC_HINT, 'ADDRESS_NOT_PUBLIC'],
]

describe('a refusal that states its cause is worded by that cause', () => {
  test('every cause the Kernel states has one wording, and every wording a cause', () => {
    expect(Object.keys(CAUSE_WORDING).toSorted()).toEqual(CAUSES.toSorted())
  })

  test.each(CAUSES)('%s is never given the sentence of another cause', (cause) => {
    const said = words(INSTALL_CAUSES[cause], { ...EVERYTHING, cause }, GUARDS)
    for (const [sentence, owner] of WRITTEN_FOR) {
      if (owner !== cause) expect(said).not.toContain(sentence)
    }
  })

  test('no two causes share a next step, but those of a Kernel or store defect', () => {
    const hints = new Map<string, InstallCause[]>()
    for (const cause of CAUSES) {
      const { hint } = schemaRefusal(INSTALL_CAUSES[cause], { cause }, GUARDS)
      if (hint !== undefined) hints.set(hint, [...(hints.get(hint) ?? []), cause])
    }
    expect([...hints.values()].filter((causes) => causes.length > 1)).toEqual([])
  })

  test('a dependency cycle names both Domains, and never a missing dependency', () => {
    const cycle = {
      phase: 'dependency',
      origin: 'a.cycle.test',
      dependency: 'b.cycle.test',
      cause: 'DEPENDENCY_CYCLE',
    }
    expect(schemaRefusal('SCHEMA_DEPENDENCY_MISSING', cycle)).toEqual({
      facts: [
        'a.cycle.test requires b.cycle.test, which requires a.cycle.test, directly or through other Domains',
      ],
      hint: 'These Domains depend on each other in a cycle: remove one of these dependencies, then install again.',
    })
    const itself = { ...cycle, dependency: 'a.cycle.test' }
    expect(schemaRefusal('SCHEMA_DEPENDENCY_MISSING', itself).facts).toEqual([
      'a.cycle.test requires itself',
    ])
  })

  test('a missing dependency keeps its line, and says what to install', () => {
    const missing = {
      phase: 'dependency',
      origin: 'crm.test',
      dependency: 'mail.test',
      expected: revision('1'),
    }
    const before = schemaRefusal('SCHEMA_DEPENDENCY_MISSING', missing)
    expect(
      schemaRefusal('SCHEMA_DEPENDENCY_MISSING', { ...missing, cause: 'DEPENDENCY_NOT_INSTALLED' }),
    ).toEqual({ ...before, hint: 'Install mail.test first, or in the same command.' })
  })

  test('a cause this CLI does not know shows its name and what its details state, nothing else', () => {
    const later = {
      phase: 'dependency',
      origin: 'crm.test',
      dependency: 'mail.test',
      expected: revision('1'),
      deployment: 'dep-1',
      concerns: [{ key: 'crm.test:class.Thread', rule: 'CLASS_NOT_FOUND' }],
      cause: 'CAUSE_OF_A_LATER_KERNEL',
    }
    for (const code of [...new Set(Object.values(INSTALL_CAUSES))].filter((code) =>
      code.startsWith('SCHEMA_'),
    )) {
      expect(schemaRefusal(code, later)).toEqual({
        facts: [
          'cause: CAUSE_OF_A_LATER_KERNEL',
          'Domain: crm.test',
          'deployment: dep-1',
          'element: crm.test:class.Thread (CLASS_NOT_FOUND)',
        ],
      })
    }
    // A Schema code of a later Kernel, and a cause not in the shape of one.
    expect(schemaRefusal('SCHEMA_OF_A_LATER_KERNEL', later).facts[0]).toBe(
      'cause: CAUSE_OF_A_LATER_KERNEL',
    )
    expect(
      schemaRefusal('SCHEMA_DEPENDENCY_MISSING', { ...later, cause: 'later\u001b[2J' }).facts,
    ).not.toContainEqual(expect.stringContaining('cause'))
  })

  test('the cause of a refusal outside Schema changes is not read', () => {
    // SCHEDULE_REFUSED states its own causes, worded by its own hint.
    expect(schemaRefusal('SCHEDULE_REFUSED', { cause: 'NOT_DURABLE', origin: 'crm.test' })).toEqual(
      { facts: [] },
    )
  })

  test('the Domain: its origin, or the entry of the request while it is not known', () => {
    const at = (details: object) =>
      schemaRefusal('SCHEMA_ARTIFACT_INVALID', {
        phase: 'release',
        cause: 'TOKEN_REQUIRED',
        ...details,
      })
    expect(at({ path: '/domains/1' })).toEqual({
      facts: ['Domain: /domains/1 in the request'],
      hint: 'The deployment asks for a delivery token: install again with --token.',
    })
    expect(at({ path: '/domains/1', origin: 'crm.test' }).facts).toEqual(['Domain: crm.test'])
    // An input path is no entry of the request.
    expect(at({ path: '/domains' }).facts).toEqual([])
    expect(at({ path: '/domains/1/source' }).facts).toEqual([])
  })

  test('the elements a refusal concerns, and how many more it left out', () => {
    const concerns = Array.from({ length: 20 }, (_, index) => ({
      key: `crm.test:core.n${index}`,
      ...(index === 0 ? { at: 'crm.test:class.Notice.property.title' } : {}),
      ...(index === 1 ? { rule: 'SCOPE_TARGET_NOT_FOUND' } : {}),
    }))
    const { facts } = schemaRefusal('SCHEMA_UPGRADE_INCOMPATIBLE', {
      phase: 'upgrade',
      origin: 'crm.test',
      cause: 'CORE_CHANGED_ON_BOTH_SIDES',
      concerns: [...concerns, { at: 'no key' }, { key: 'crm.test:core.bad\u0007' }],
      omitted: 7,
    })
    expect(facts).toEqual([
      'Domain: crm.test',
      'element: crm.test:core.n0 at crm.test:class.Notice.property.title',
      'element: crm.test:core.n1 (SCOPE_TARGET_NOT_FOUND)',
      ...concerns.slice(2).map(({ key }) => `element: ${key}`),
      'and 7 more',
    ])
  })

  test('a cause its message words adds nothing to it', () => {
    for (const cause of ['CHANGE_SUPERSEDED', 'INSTANCE_TOO_LARGE', 'SCOPE_TARGET_NOT_FOUND']) {
      expect(schemaRefusal(INSTALL_CAUSES[cause as InstallCause], { cause })).toEqual({ facts: [] })
    }
  })

  test('a guard states which guard moved: the revision installed, or the release served', () => {
    const guard = { phase: 'guard', origin: 'crm.test', expected: revision('1'), actual: null }
    // Without what the request expected, the code alone cannot tell them apart; the cause does.
    expect(words('SCHEMA_REVISION_CONFLICT', guard, undefined)).toBe(
      `crm.test: expected ${revision('1')}, found none`,
    )
    expect(
      words('SCHEMA_REVISION_CONFLICT', { ...guard, cause: 'RELEASE_NOT_EXPECTED' }, undefined),
    ).toContain('The deployment of crm.test serves another release')
    expect(
      words('SCHEMA_REVISION_CONFLICT', { ...guard, cause: 'REVISION_NOT_EXPECTED' }, GUARDS),
    ).toContain('crm.test changed on this Instance since this install was planned')
  })
})
