import { ResponseError } from '@astrale-os/sdk/client'
import { describe, expect, test } from 'bun:test'

import type { InstallCause } from '../install-causes'
import type { RequestGuards } from '../reasons'

import { INSTALL_CAUSES } from '../install-causes'
import { ADDRESS_NOT_PUBLIC_HINT, CAUSE_WORDING, requestState, schemaRefusal } from '../reasons'
import { transportFailure } from './failure-fixtures'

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
  proposedOpeningDocument: {
    entries: 28593,
    bytes: 571200,
    entryLimit: 28592,
    byteLimit: 67108864,
  },
}
const GUARDS: RequestGuards = {
  revisions: [revision('1')],
  releases: [revision('1')],
  consents: [],
}

/** What a person reads of a refusal: its facts, then its hint. */
function words(code: string, details: unknown, guards: RequestGuards | undefined): string {
  const { facts, hint } = schemaRefusal('installation', code, details, guards)
  return [...facts, ...(hint === undefined ? [] : [hint])].join('\n')
}

/** Sentences written for one cause, by the cause they were written for. */
const WRITTEN_FOR: readonly (readonly [string, ...InstallCause[]])[] = [
  ['installed and ready', 'DEPENDENCY_NOT_INSTALLED'],
  ['depend on each other in a cycle', 'DEPENDENCY_CYCLE'],
  ['changed on this Instance since this install was planned', 'REVISION_NOT_EXPECTED'],
  ['serves another release than the one this install was planned from', 'RELEASE_NOT_EXPECTED'],
  ['Another schema change was activated first', 'CHANGED_MEANWHILE'],
  ['installed issuer:', 'ISSUER_CHANGED', 'ISSUER_UNCONFIRMED'],
  ['--allow-issuer-change', 'ISSUER_CHANGED'],
  ['replaced issuers in flight', 'TOO_MANY_ISSUERS'],
  ['Uninstall its dependents first', 'DEPENDENTS_PRESENT'],
  ['dependent:', 'DEPENDENTS_PRESENT'],
  ['that a purge of', 'PURGEABLE_MINIMUM'],
  ['denied:', 'REQUIREMENTS_UNSATISFIED'],
  ['Root may do this', 'REQUIREMENTS_UNSATISFIED'],
  ['with this change; the limit is', 'INSTANCE_TOO_LARGE'],
  [ADDRESS_NOT_PUBLIC_HINT, 'ADDRESS_NOT_PUBLIC'],
]

describe('a refusal that states its cause is worded by that cause', () => {
  test('every cause the Kernel states has one wording, and every wording a cause', () => {
    expect(Object.keys(CAUSE_WORDING).toSorted()).toEqual(CAUSES.toSorted())
  })

  test.each(CAUSES)('%s is never given the sentence of another cause', (cause) => {
    const said = words(INSTALL_CAUSES[cause], { ...EVERYTHING, cause }, GUARDS)
    for (const [sentence, ...owners] of WRITTEN_FOR) {
      if (!owners.includes(cause)) expect(said).not.toContain(sentence)
    }
  })

  test('no two causes share a next step, but those of a Kernel or store defect', () => {
    const hints = new Map<string, InstallCause[]>()
    for (const cause of CAUSES) {
      const { hint } = schemaRefusal('installation', INSTALL_CAUSES[cause], { cause }, GUARDS)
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
    expect(schemaRefusal('installation', 'SCHEMA_DEPENDENCY_MISSING', cycle)).toEqual({
      facts: [
        'a.cycle.test requires b.cycle.test, which requires a.cycle.test, directly or through other Domains',
      ],
      hint: 'These Domains depend on each other in a cycle: remove one of these dependencies, then install again.',
    })
    const itself = { ...cycle, dependency: 'a.cycle.test' }
    expect(schemaRefusal('installation', 'SCHEMA_DEPENDENCY_MISSING', itself).facts).toEqual([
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
    const before = schemaRefusal('installation', 'SCHEMA_DEPENDENCY_MISSING', missing)
    expect(
      schemaRefusal('installation', 'SCHEMA_DEPENDENCY_MISSING', {
        ...missing,
        cause: 'DEPENDENCY_NOT_INSTALLED',
      }),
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
      expect(schemaRefusal('installation', code, later)).toEqual({
        facts: [
          'cause: CAUSE_OF_A_LATER_KERNEL',
          'Domain: crm.test',
          'deployment: dep-1',
          'element: crm.test:class.Thread (CLASS_NOT_FOUND)',
        ],
      })
    }
    // A Schema code of a later Kernel, and a cause not in the shape of one.
    expect(schemaRefusal('installation', 'SCHEMA_OF_A_LATER_KERNEL', later).facts[0]).toBe(
      'cause: CAUSE_OF_A_LATER_KERNEL',
    )
    expect(
      schemaRefusal('installation', 'SCHEMA_DEPENDENCY_MISSING', {
        ...later,
        cause: 'later\u001b[2J',
      }).facts,
    ).not.toContainEqual(expect.stringContaining('cause'))
  })

  test('the cause of a refusal outside Schema changes is not read', () => {
    // SCHEDULE_REFUSED states its own causes, worded by its own hint.
    expect(
      schemaRefusal('installation', 'SCHEDULE_REFUSED', {
        cause: 'NOT_DURABLE',
        origin: 'crm.test',
      }),
    ).toEqual({ facts: [] })
  })

  test('the Domain: its origin, or the entry of the request while it is not known', () => {
    const at = (details: object) =>
      schemaRefusal('installation', 'SCHEMA_ARTIFACT_INVALID', {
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
    const { facts } = schemaRefusal('installation', 'SCHEMA_UPGRADE_INCOMPATIBLE', {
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
      expect(
        schemaRefusal('installation', INSTALL_CAUSES[cause as InstallCause], { cause }),
      ).toEqual({ facts: [] })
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

describe('an Instance too large shows the size the change could reach, beside its limits', () => {
  const refusal = (
    proposedOpeningDocument?: unknown,
    refused: 'installation' | 'call' = 'installation',
  ) =>
    schemaRefusal(refused, INSTALL_CAUSES.INSTANCE_TOO_LARGE, {
      cause: 'INSTANCE_TOO_LARGE',
      ...(proposedOpeningDocument === undefined ? {} : { proposedOpeningDocument }),
    })
  const ENTRIES_OVER = { entries: 28593, bytes: 571200, entryLimit: 28592, byteLimit: 67108864 }

  test('entries over their limit: both figures, each beside its limit', () => {
    expect(refusal(ENTRIES_OVER)).toEqual({
      facts: [
        'entries: up to 28593 with this change; the limit is 28592',
        'size: up to 557.8 KiB (571200 bytes) with this change; the limit is 64 MiB (67108864 bytes)',
      ],
    })
  })

  test('bytes over their limit: both figures, each beside its limit', () => {
    const bytesOver = { entries: 612480, bytes: 67240003, entryLimit: 1000000, byteLimit: 67108864 }
    expect(refusal(bytesOver)).toEqual({
      facts: [
        'entries: up to 612480 with this change; the limit is 1000000',
        'size: up to 64.1 MiB (67240003 bytes) with this change; the limit is 64 MiB (67108864 bytes)',
      ],
    })
  })

  test('the cause alone, as an older Kernel or a failure it saved states it, adds nothing', () => {
    expect(refusal()).toEqual({ facts: [] })
  })

  test.each([
    ['a member missing', { entries: 28593, bytes: 571200, entryLimit: 28592 }],
    ['a negative member', { ...ENTRIES_OVER, entries: -1 }],
    ['a member not an integer', { ...ENTRIES_OVER, bytes: 571200.5 }],
    ['a member past the safe integers', { ...ENTRIES_OVER, byteLimit: 2 ** 53 }],
    ['a member not a number', { ...ENTRIES_OVER, entryLimit: '28592' }],
    ['an extra member', { ...ENTRIES_OVER, documents: 1 }],
    ['a list', [28593, 571200, 28592, 67108864]],
    ['null', null],
  ])('%s: printed as the cause alone, as before', (_, malformed) => {
    expect(refusal(malformed)).toEqual({ facts: [] })
  })

  test("another call's refusal is not read as one", () => {
    expect(refusal(ENTRIES_OVER, 'call')).toEqual({ facts: [] })
  })
})

describe('a cause raised on several branches is worded true on each', () => {
  /** The hint of a cause, with the details given. */
  const hint = (cause: InstallCause, details: object = {}) =>
    schemaRefusal('installation', INSTALL_CAUSES[cause], { ...details, cause }).hint
  /** The phases a refusal of reading a release names, and none. */
  const PHASES = [
    'release',
    'publication',
    'bundle',
    'delivery',
    'issuer-discovery',
    'issuer-keys',
    'attestation',
    'artifact',
    undefined,
  ]
  const at = (phase: string | undefined) => (phase === undefined ? {} : { phase })

  test.each([
    [
      'NOTHING_TO_CHANGE',
      'These releases are already active on this Instance, so the repair session would change nothing and was not opened: install a revised release.',
    ],
    [
      'RELEASE_UNAVAILABLE',
      'This Instance could not keep or read its copy of the release: install again later; if it persists, report it with its cause, RELEASE_UNAVAILABLE.',
    ],
    [
      'DEPLOYMENT_UNREACHABLE',
      "The deployment or its issuer did not answer, or answered with an error, or this Instance could not check the release's signature: check that the deployment is up and install again; if it persists, report it with its cause, DEPLOYMENT_UNREACHABLE.",
    ],
    [
      'RESPONSE_INVALID',
      'What the deployment or its issuer served is not valid: its publisher must correct the release or the deployment and publish again.',
    ],
    [
      'SIGNATURE_FOR_ANOTHER_RELEASE',
      "The deployment's signature does not match this release or this request: install again; if it persists, its publisher must correct the deployment.",
    ],
    [
      'CAPABILITY_NOT_FOUND',
      "A capability names a Function, Class or Operation this Instance does not have, or a holder that is not one of the release's Identities: correct the release and publish again; if every name is right, report it with its cause, CAPABILITY_NOT_FOUND.",
    ],
    [
      'STORE_REFUSED',
      'The store of this Instance refused a write of this change, and would refuse it again: report it with its cause, STORE_REFUSED.',
    ],
    [
      'VALIDATION_REFUSED',
      'The store of this Instance refused to read the stored data for this check, and would refuse it again: report it with its cause, VALIDATION_REFUSED.',
    ],
    [
      'DOMAIN_IDENTITY_CHANGED',
      'This is a fault of the Kernel, not of a Domain: report it with its cause, DOMAIN_IDENTITY_CHANGED.',
    ],
  ] as const)('%s has one sentence, true on every branch that raises it', (cause, sentence) => {
    for (const phase of PHASES) expect(hint(cause, at(phase))).toBe(sentence)
  })

  test.each([
    [
      'SOURCE_INVALID',
      'bundle',
      'The release of this Domain does not meet the requirements it declares: correct the release and build it again.',
      'The address of this Domain, or its delivery token, is not one the Kernel reads: use its deployment URL, without credentials, query or fragment, and a token that is not empty.',
    ],
    [
      'WRONG_MEDIA_TYPE',
      'release',
      "The deployment answered with another kind of document: check that the address is the Domain's deployment URL.",
      'The deployment, or its issuer, serves one of its documents under the wrong media type: its publisher must correct the deployment.',
    ],
    [
      'BUNDLE_ON_ANOTHER_ORIGIN',
      'delivery',
      'The release names a delivery address on another origin than its deployment: its publisher must serve both from one.',
      'The release names a Bundle served from another origin: its publisher must serve both from one.',
    ],
    [
      'BUNDLE_MISSING',
      'delivery',
      'The release does not say where its deployment hands it over: its publisher must deploy it with delivery turned on.',
      'The release names no Bundle its deployment serves: its publisher must deploy it again.',
    ],
  ] as const)(
    '%s in phase %s is worded apart from every other phase',
    (cause, own, inOwn, other) => {
      expect(hint(cause, { phase: own })).toBe(inOwn)
      for (const phase of PHASES.filter((phase) => phase !== own)) {
        expect(hint(cause, at(phase))).toBe(other)
      }
    },
  )

  test('a record of dependencies that is not coherent names both Domains, and is reported', () => {
    const details = { phase: 'dependency', origin: 'crm.test', dependency: 'mail.test' }
    expect(
      schemaRefusal('installation', 'SCHEMA_DEPENDENCY_MISSING', {
        ...details,
        cause: 'STORED_DEPENDENCY_MISSING',
      }),
    ).toEqual({
      facts: ['crm.test requires mail.test'],
      hint: "This Instance's record of a Domain's dependencies is not coherent: report it with its cause, STORED_DEPENDENCY_MISSING.",
    })
  })

  describe('an issuer change', () => {
    const issuers = {
      phase: 'upgrade',
      origin: 'crm.test',
      issue: 'issuer-changed',
      installedIssuer: 'https://old.test',
      replacementIssuer: 'https://new.test',
      cause: 'ISSUER_CHANGED',
    }
    const domain = { phase: 'upgrade', origin: 'crm.test', cause: 'ISSUER_CHANGED' }
    const consented = (...consents: string[]): RequestGuards => ({ ...GUARDS, consents })
    const code = 'SCHEMA_UPGRADE_INCOMPATIBLE'

    test('a consent this install sent that the Kernel does not echo matched: none covers the issuer of this Kernel', () => {
      const kernelIssuer =
        'Installing it changes the issuer of crm.test, and no consent covers a change to or from the issuer of this Kernel: install crm.test from a deployment of its installed issuer.'
      expect(schemaRefusal('installation', code, issuers, consented('crm.test'))).toEqual({
        facts: ['installed issuer: https://old.test', 'replacement issuer: https://new.test'],
        hint: kernelIssuer,
      })
      // Without the issuers, the same step.
      expect(schemaRefusal('installation', code, domain, consented('crm.test'))).toEqual({
        facts: ['Domain: crm.test'],
        hint: kernelIssuer,
      })
    })

    test('without a consent this command sent for its origin, a consent is asked for', () => {
      // Read without the request, sent with no consent, or with a consent for another origin.
      for (const guards of [undefined, GUARDS, consented('mail.test')]) {
        expect(schemaRefusal('installation', code, issuers, guards)).toEqual({
          facts: ['installed issuer: https://old.test', 'replacement issuer: https://new.test'],
          hint:
            'Installing it changes the issuer of crm.test. Consent by installing its deployment URL with ' +
            '--allow-issuer-change=crm.test (--allow-issuer-change covers a new deployment of the same ' +
            'line), or confirm it at a terminal.',
        })
        expect(schemaRefusal('installation', code, domain, guards)).toEqual({
          facts: ['Domain: crm.test'],
          hint:
            'Installing it changes the issuer of this Domain. Consent with ' +
            '--allow-issuer-change=crm.test (--allow-issuer-change covers a new deployment of the ' +
            'same line), or confirm it at a terminal.',
        })
      }
    })

    test('a consent echoed did not match: the installation moved, as before', () => {
      const echoed = { ...issuers, consented: { from: 'https://a.test', to: 'https://b.test' } }
      const { cause: _, ...withoutCause } = echoed
      const refusal = schemaRefusal('installation', code, echoed, consented('crm.test'))
      expect(refusal).toEqual(schemaRefusal('installation', code, withoutCause))
      expect(refusal.hint).toContain('the installation changed after it was read')
      expect(refusal.hint).not.toContain('issuer of this Kernel')
    })
  })

  describe('an issuer change the installed version does not confirm', () => {
    const code = 'SCHEMA_UPGRADE_INCOMPATIBLE'
    const details = {
      phase: 'upgrade',
      issue: 'issuer-unconfirmed',
      cause: 'ISSUER_UNCONFIRMED',
      origin: 'crm.test',
      installedIssuer: 'https://old.test',
      replacementIssuer: 'https://new.test',
    }
    const issuers = ['installed issuer: https://old.test', 'replacement issuer: https://new.test']
    const guards: RequestGuards = { ...GUARDS, consents: ['crm.test'] }

    test.each([
      [
        'no',
        'The installed version of crm.test does not know the replacement issuer. Only Root may move it there (`--as root`).',
      ],
      [
        'none',
        'The installed version of crm.test did not answer. Nothing was installed, so trying again is safe; or install it as Root (`--as root`).',
      ],
      [
        'withdrawn',
        'The installed version of crm.test was withdrawn, so it can confirm nothing. Root must update it (`--as root`).',
      ],
    ])('answered %s: both issuers, and who may do it', (answer, hint) => {
      // The person gave the consent already: the same words with and without it.
      for (const expected of [guards, undefined]) {
        expect(schemaRefusal('installation', code, { ...details, answer }, expected)).toEqual({
          facts: issuers,
          hint,
        })
      }
    })

    test('an answer this CLI does not know is shown, and claims no case', () => {
      for (const answer of ['later', 'constructor']) {
        expect(schemaRefusal('installation', code, { ...details, answer }, guards)).toEqual({
          facts: ['cause: ISSUER_UNCONFIRMED', 'Domain: crm.test', ...issuers, `answer: ${answer}`],
        })
      }
    })

    test('incomplete details show what they state, and claim no case', () => {
      const whole = { ...details, answer: 'no' }
      const shown = {
        origin: 'Domain: crm.test',
        installedIssuer: issuers[0]!,
        replacementIssuer: issuers[1]!,
        answer: 'answer: no',
      }
      for (const missing of Object.keys(shown)) {
        for (const value of [undefined, 7, 'bad\u0007']) {
          expect(
            schemaRefusal('installation', code, { ...whole, [missing]: value }, guards),
            `${missing}: ${value}`,
          ).toEqual({
            facts: [
              'cause: ISSUER_UNCONFIRMED',
              ...Object.entries(shown).flatMap(([name, line]) => (name === missing ? [] : [line])),
            ],
          })
        }
      }
      expect(
        schemaRefusal('installation', code, { ...whole, issue: 'of-a-later-kernel' }).hint,
      ).toBeUndefined()
    })
  })
})

describe("another call's refusal is worded as if it stated no cause", () => {
  /** Every code a cause is read under, and a Schema code of a later Kernel. */
  const CODES = [...new Set(Object.values(INSTALL_CAUSES)), 'SCHEMA_OF_A_LATER_KERNEL']

  test.each(CODES)('%s, whatever cause it states', (code) => {
    const { cause: _, ...details } = EVERYTHING as typeof EVERYTHING & { cause?: string }
    const without = schemaRefusal('call', code, details, GUARDS)
    expect(without).toEqual(schemaRefusal('installation', code, details, GUARDS))
    for (const cause of [...CAUSES, 'CAUSE_OF_A_LATER_KERNEL']) {
      expect(schemaRefusal('call', code, { ...details, cause }, GUARDS)).toEqual(without)
    }
  })
})

describe('an install or uninstall refused before its Execution was recorded', () => {
  const INVOCATION = 'call-1' as never
  const answer = (code: number, reason?: unknown) =>
    new ResponseError(code as never, 'Refused.', INVOCATION, reason as never)
  const backend = (details: object) => ({ code: 'SCHEMA_BACKEND_FAILED', details })

  /** What the Kernel states only of a call that recorded nothing. */
  const PROOFS = [
    backend({ cause: 'DEPLOYMENT_UNREACHABLE', path: '/domains/0' }),
    // The storage of the Kernel did not answer for an entry of the request: no cause names it.
    backend({ path: '/domains/0' }),
  ]

  test('did not start on an answer the Kernel gives only when it recorded nothing', () => {
    for (const reason of PROOFS) {
      expect(requestState(answer(5001, reason), { installation: 'fresh', entries: 1 })).toEqual({
        kind: 'refused',
        recordedNothing: true,
      } as never)
      // Under an operation the person named, one sent before may have started.
      expect(requestState(answer(5001, reason), { installation: 'named', entries: 1 })).toEqual({
        kind: 'unknown',
        startedNothing: true,
      })
      // Another code states no proof, whatever its details.
      for (const code of [5002, 5000, 4004, 4005]) {
        const state = requestState(answer(code, reason), { installation: 'fresh', entries: 1 })
        expect(state).toEqual({ kind: 'unknown' })
      }
    }
  })

  /** @evidence TEST-CLI-CONNECTION-RECORDED-NOTHING-CLOSED-LIST */
  test('may have started on any other cause, one this CLI does not know included', () => {
    const causes = [...CAUSES, 'CAUSE_OF_A_LATER_KERNEL'].filter(
      (cause) => cause !== 'DEPLOYMENT_UNREACHABLE',
    )
    for (const installation of ['fresh', 'named'] as const) {
      for (const cause of causes) {
        for (const details of [{ cause }, { cause, path: '/domains/0' }]) {
          for (const code of ['SCHEMA_BACKEND_FAILED', 'SCHEMA_OF_A_LATER_KERNEL']) {
            const state = requestState(answer(5001, { code, details }), { installation })
            expect(state, `${code} ${cause}`).toEqual({ kind: 'unknown' })
          }
        }
      }
    }
  })

  test('ran nothing on a refusal its code alone shows, which does not prove it recorded nothing', () => {
    for (const [code, reason] of [
      [4001, { code: 'SCHEMA_CHANGE_ACTIVE', details: { cause: 'CHANGE_ACTIVE' } }],
      [2004, { code: 'FUNCTION_DENIED', details: {} }],
      [1003, { code: 'SCHEMA_INPUT_INVALID', details: { cause: 'REQUEST_INVALID' } }],
    ] as const) {
      expect(requestState(answer(code, reason), { installation: 'fresh' })).toEqual({
        kind: 'refused',
      } as never)
    }
  })

  test('names an Execution only from the Kernel saying the outcome of this call is unknown', () => {
    const named = (code: number, reason: string, execution: unknown) =>
      requestState(answer(code, { code: reason, details: { execution } }), {
        installation: 'fresh',
      })
    const known = { kind: 'unknown', execution: 'execution-1' }
    expect(named(5002, 'FUNCTION_OUTCOME_UNKNOWN', 'execution-1')).toEqual(known as never)
    for (const state of [
      named(5001, 'FUNCTION_OUTCOME_UNKNOWN', 'execution-1'),
      named(5002, 'SCHEMA_BACKEND_FAILED', 'execution-1'),
      ...['--help', '-x', '', 'a b', 'a\nb', '$(id)', 7, null].map((id) =>
        named(5002, 'FUNCTION_OUTCOME_UNKNOWN', id),
      ),
    ]) {
      expect(state).toEqual({ kind: 'unknown' })
    }
  })

  test('may have started on every other answer', () => {
    for (const error of [
      answer(5001, backend({})),
      answer(5001),
      // A cause outside a backend failure of a Schema change, or not in the shape of one.
      answer(5001, { code: 'BACKEND_UNAVAILABLE', details: { cause: 'DEPLOYMENT_UNREACHABLE' } }),
      answer(5001, backend({ cause: 7 })),
      answer(5001, backend({ cause: 7, path: '/domains/0' })),
      answer(5001, backend({ cause: null, path: '/domains/0' })),
      answer(5001, backend({ path: '/domains' })),
      answer(5001, backend({ path: '/domains/1' })),
      answer(5001, backend({ cause: 'DEPLOYMENT_UNREACHABLE', path: '/domains/1' })),
      answer(5001, { code: 'BACKEND_UNAVAILABLE', details: { path: '/domains/0' } }),
      transportFailure('The connection closed.', 'receive', {
        kind: 'invocation',
        delivery: 'unknown',
      }),
    ]) {
      expect(requestState(error, { installation: 'fresh', entries: 1 }).kind).toBe('unknown')
    }
    // Sent again under an operation sent before: the Execution may stem from the first.
    const resent = answer(5001, PROOFS[0])
    expect(requestState(resent, { installation: 'fresh', sentBefore: true }).kind).toBe('unknown')
  })

  test('another call is not read so: its 5001 may have run whatever it states', () => {
    for (const reason of PROOFS) {
      expect(requestState(answer(5001, reason))).toEqual({ kind: 'unknown' })
    }
  })
})
