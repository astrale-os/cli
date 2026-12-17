import type {
  DomainBundle,
  DomainDependencies,
  DomainInfo,
  InstalledRelease,
  InstallRequest,
  InstallResult,
} from '@astrale-os/sdk/client/schema'
import type { DomainRelease } from '@astrale-os/sdk/release'

import { ResponseError } from '@astrale-os/sdk/client'
import { compile } from '@astrale-os/sdk/deployment/build'
import { assemble } from '@astrale-os/sdk/deployment/release'
import { defineDomain, requirements } from '@astrale-os/sdk/domain'
import { defineRuntime } from '@astrale-os/sdk/runtime'
import {
  bundle,
  classIcon,
  defineSchema,
  nodeClass,
  property,
  schema,
} from '@astrale-os/sdk/schema'
import { describe, expect, test } from 'bun:test'
import { z } from 'zod'

import type { ServedDeployment } from '../../../lib/deployment/release'
import type { PrecheckKernel, PrecheckRoot } from '../install-precheck'
import type { ReferenceInstallDependencies } from '../release-install'

import { connectAdminRegistry } from '../../../admin/registry'
import {
  fakeAdmin,
  publication,
  type FakeDomain,
  type FakeRelease,
} from '../../../admin/registry/__tests__/fake-admin'
import { captureProcess, human } from '../../__tests__/fixtures/process'
import { precheckInstall, proposeDependentVersions, unexcused } from '../install-precheck'
import { installByReference } from '../release-install'
import { heldOperations, TARGET } from './operations.fixture'

/**
 * The install pre-check (Résolution [.78239], Installation [.69634]): before an install is sent,
 * the CLI judges the Domains it reaches on the state it would commit, as the Kernel does ([.96185]),
 * with the SDK's `schema.compatibility` and, for each installed dependent the install would break,
 * proposes the highest stable compatible Publication of it in a grouped install. The schemas are
 * real: each fixture is a Domain built and sealed by the SDK, so the pre-check judges exactly the
 * bundles a Kernel would.
 */

const SHELL = 'shell.astrale.ai'
const CRM = 'crm.example.test'
const NOTES = 'notes.example.test'
const TASKS = 'tasks.example.test'
const GENERATED = '4a4c9a18-50f6-4d84-a7b7-2d83e3e45dc8'
const INSTALLER = 'installer'
const INVOCATION = {
  source: 'https://kernel.test',
  id: 'install-precheck',
} as ConstructorParameters<typeof ResponseError>[2]

const icon = classIcon.neutral
const policies = { read: true } as const
const Member = nodeClass({ icon, inheritance: 'open', policies })
const Badge = nodeClass({ icon, inheritance: 'open', policies })
/** A Class whose Property every Class that extends it inherits, wherever it is declared. */
const Named = nodeClass({
  icon,
  inheritance: 'open',
  policies,
  properties: { title: property(z.string()) },
})
/** Shell R1 declares Member and Named; R2 drops both for Badge (breaking); R1b adds Badge beside them. */
const ShellR1 = defineSchema(SHELL, { name: 'Test Domain', classes: { Member, Named } })
const ShellR2 = defineSchema(SHELL, { name: 'Test Domain', classes: { Badge } })
const ShellR1b = defineSchema(SHELL, { name: 'Test Domain', classes: { Member, Named, Badge } })
/** CRM 1.1.0 extends Shell R1's Member; CRM 1.2.0 was rebuilt against R2 and extends Badge. */
const CrmR1 = defineSchema(CRM, {
  name: 'Test Domain',
  dependencies: { shell: ShellR1 },
  classes: { Profile: nodeClass({ extends: [Member], icon, inheritance: 'open', policies }) },
})
const CrmR2 = defineSchema(CRM, {
  name: 'Test Domain',
  dependencies: { shell: ShellR2 },
  classes: { Card: nodeClass({ extends: [Badge], icon, policies }) },
})
/** Notes depends on Shell R1 and uses nothing in it: every Shell revision holds for it. */
const NotesR1 = defineSchema(NOTES, {
  name: 'Test Domain',
  dependencies: { shell: ShellR1 },
  classes: { Note: nodeClass({ icon, policies }) },
})
/** Tasks uses nothing of Shell structurally but declares Member as a capability. */
const TasksR1 = defineSchema(TASKS, {
  name: 'Test Domain',
  dependencies: { shell: ShellR1 },
  classes: { Task: nodeClass({ icon, policies }) },
})

/**
 * Ledger depends on CRM only; its Entry extends CRM's Profile, which extends Shell's Member. It needs
 * nothing of Shell itself: Member has no Property to inherit.
 */
const LEDGER = 'ledger.example.test'
const LedgerR1 = defineSchema(LEDGER, {
  name: 'Test Domain',
  dependencies: { crm: CrmR1 },
  classes: { Entry: nodeClass({ extends: [CrmR1.classes.Profile!.ref], icon, policies }) },
})
/** Archive's Record extends Shell's Named; Journal depends on Archive only and extends Record. */
const ARCHIVE = 'archive.example.test'
const JOURNAL = 'journal.example.test'
const ArchiveR1 = defineSchema(ARCHIVE, {
  name: 'Test Domain',
  dependencies: { shell: ShellR1 },
  classes: { Record: nodeClass({ extends: [Named], icon, inheritance: 'open', policies }) },
})
const JournalR1 = defineSchema(JOURNAL, {
  name: 'Test Domain',
  dependencies: { archive: ArchiveR1 },
  classes: { Page: nodeClass({ extends: [ArchiveR1.classes.Record!.ref], icon, policies }) },
})

const R = {
  shell1: schema.revision(ShellR1),
  shell2: schema.revision(ShellR2),
  shell1b: schema.revision(ShellR1b),
  crm1: schema.revision(CrmR1),
  crm2: schema.revision(CrmR2),
}

interface Built {
  readonly url: string
  readonly document: DomainRelease
  readonly bundle: bundle.Bundle
  readonly served: ServedDeployment
}

function built<const Source extends schema.DomainSchema>(
  source: Source,
  url: string,
  required?: Parameters<typeof requirements>[0],
): Built {
  const runtime = defineRuntime<Source>()({
    integrations: {},
    initialize: () => ({ providers: {} }),
    functions: [],
  })
  const build = compile(
    defineDomain({
      schema: source,
      runtime,
      ...(required === undefined ? {} : { requirements: requirements(required) }),
    }),
  )
  const release = assemble(build, `sha256:${'b'.repeat(64)}`, url)
  const document = release.document
  return {
    url,
    document,
    bundle: bundle.decode(build.schema.bundle.bytes()),
    served: {
      origin: document.origin,
      issuer: document.identity.issuer,
      revision: document.schema.revision,
      pin: { kind: 'release', release: document.digest, build: document.build.digest },
      release: document,
    },
  }
}

const shellMember = schema.resolve(ShellR1).classes.Member
const shellTitle = schema.resolve(ShellR1).classes.Named.properties.title
const shellBadge = schema.resolve(ShellR2).classes.Badge
const deployments = {
  shell1: built(ShellR1, 'https://shell-r1.svc.registry-proof.test'),
  shell2: built(ShellR2, 'https://shell-r2.svc.registry-proof.test'),
  shell1b: built(ShellR1b, 'https://shell-r1b.svc.registry-proof.test'),
  crm1: built(CrmR1, 'https://crm-r1.svc.registry-proof.test'),
  crm2: built(CrmR2, 'https://crm-r2.svc.registry-proof.test'),
  notes1: built(NotesR1, 'https://notes-r1.svc.registry-proof.test'),
  tasks1: built(TasksR1, 'https://tasks-r1.svc.registry-proof.test', {
    classes: [{ class: shellMember, operations: ['read'] }],
  }),
  ledger1: built(LedgerR1, 'https://ledger-r1.svc.registry-proof.test'),
  /** CRM R2 declaring Shell R2's Badge as a capability. */
  crm2Badge: built(CrmR2, 'https://crm-r2-badge.svc.registry-proof.test', {
    classes: [{ class: shellBadge, operations: ['read'] }],
  }),
  archive1: built(ArchiveR1, 'https://archive-r1.svc.registry-proof.test'),
  journal1: built(JournalR1, 'https://journal-r1.svc.registry-proof.test'),
}

function installedFrom(deployment: Built): InstalledRelease {
  return {
    origin: deployment.document.origin,
    revision: deployment.document.schema.revision,
    issuer: deployment.document.identity.issuer,
    url: new URL(deployment.url).origin,
    pin: deployment.served.pin,
    inFlight: [],
  } as unknown as InstalledRelease
}

function info(deployment: Built): DomainInfo {
  return {
    origin: deployment.document.origin,
    revision: deployment.document.schema.revision,
    capabilities: { requested: deployment.document.requirements.capabilities, materialized: {} },
  } as unknown as DomainInfo
}

/** A Kernel showing `installed` to the caller, `hidden` installed but not readable by it. */
function kernel(installed: readonly Built[], hidden: readonly string[] = []) {
  const reads: string[] = []
  const byOrigin = new Map(installed.map((entry) => [entry.document.origin, entry] as const))
  const find = (origin: string, kind: string): Built => {
    reads.push(`${kind} ${origin}`)
    const entry = byOrigin.get(origin)
    if (entry === undefined || hidden.includes(origin)) {
      throw new ResponseError(3002 as never, 'Domain not found.', INVOCATION, {
        code: 'SCHEMA_NOT_FOUND',
        details: { origin },
      })
    }
    return entry
  }
  const api: PrecheckKernel = {
    bundle: async (origin) => {
      const entry = find(origin, 'bundle')
      return { domain: info(entry), bundle: entry.bundle } as unknown as DomainBundle
    },
    inspect: async (origin) => info(find(origin, 'inspect')),
    dependencies: async (origin) => {
      const entry = find(origin, 'dependencies')
      return {
        domain: info(entry),
        dependencies: entry.bundle.closure.map((dependency) => {
          const pinned = schema.revision(dependency)
          const active = byOrigin.get(dependency.origin)?.document.schema.revision ?? pinned
          return {
            origin: dependency.origin,
            pinned,
            active,
            binding: active === pinned ? 'exact' : 'retained',
          }
        }),
      } as unknown as DomainDependencies
    },
  }
  return { api, reads }
}

function root(
  deployment: Built,
  reference = deployment.url,
): Extract<PrecheckRoot, { kind: 'release' }> {
  return {
    kind: 'release',
    reference,
    origin: deployment.document.origin,
    release: deployment.document,
    bundle: deployment.bundle,
  }
}

/** An issue the SDK reports, by what names it; its message is the SDK's to word. */
function issue(question: string, code: string, at: string, key: string) {
  return { question, code, at, key, message: expect.any(String) }
}

describe('precheckInstall: what the Kernel judges, before the install', () => {
  test('upward: an installed Domain left lacking what it extends breaks under the moved dependency', async () => {
    const installed = [deployments.shell1, deployments.crm1, deployments.notes1]
    const verdict = await precheckInstall(
      [root(deployments.shell2)],
      installed.map(installedFrom),
      kernel(installed).api,
    )

    // Shell R2 and each Domain that imports it are judged on the Host the install commits; Notes
    // needs nothing of Shell and holds.
    expect(verdict).toMatchObject({ compared: 3, invalid: [], dependencies: [], unevaluated: [] })
    expect(verdict.dependents).toEqual([
      {
        domain: { origin: CRM, revision: R.crm1 },
        dependency: SHELL,
        expected: R.shell1,
        actual: R.shell2,
        changes: [{ key: shellMember.key, kind: 'missing' }],
        issues: [issue('schema', 'DV_REF_RESOLVES', '/classes/Profile/extends/0', shellMember.key)],
      },
    ])
  })

  test('upward: a Domain the Kernel does not show the caller is unevaluated, never guessed', async () => {
    const installed = [deployments.shell1, deployments.crm1, deployments.notes1]
    const verdict = await precheckInstall(
      [root(deployments.shell2)],
      installed.map(installedFrom),
      kernel(installed, [CRM]).api,
    )
    expect(verdict).toMatchObject({ dependents: [], unevaluated: [CRM], compared: 2 })
  })

  test('downward: CRM rebuilt against R2 does not hold on the installed Shell R1', async () => {
    const installed = [deployments.shell1, deployments.crm1]
    const verdict = await precheckInstall(
      [root(deployments.crm2)],
      installed.map(installedFrom),
      kernel(installed).api,
    )

    expect(verdict.dependencies).toEqual([
      {
        origin: CRM,
        dependency: SHELL,
        expected: R.shell2,
        actual: R.shell1,
        changes: [{ key: shellBadge.key, kind: 'missing' }],
        issues: [issue('schema', 'DV_REF_RESOLVES', '/classes/Card/extends/0', shellBadge.key)],
      },
    ])
    expect(verdict.dependents).toEqual([])
  })

  test('a declared capability counts as a use: Tasks breaks on R2 without using Member', async () => {
    const installed = [deployments.shell1, deployments.tasks1]
    const verdict = await precheckInstall(
      [root(deployments.shell2)],
      installed.map(installedFrom),
      kernel(installed).api,
    )

    expect(verdict.dependents).toEqual([
      {
        domain: { origin: TASKS, revision: schema.revision(TasksR1) },
        dependency: SHELL,
        expected: R.shell1,
        actual: R.shell2,
        changes: [{ key: shellMember.key, kind: 'missing' }],
        issues: [issue('data', 'AUTHORITY_TARGET_UNPROJECTED', shellMember.key, shellMember.key)],
      },
    ])
  })

  test('through the closure: a Domain breaks on what it inherits from a dependency it does not import', async () => {
    const installed = [deployments.shell1, deployments.crm1, deployments.ledger1]
    const ledger = await precheckInstall(
      [root(deployments.shell2)],
      installed.map(installedFrom),
      kernel(installed).api,
    )
    // Ledger extends CRM's Profile, which extends Shell's Member: Ledger needs Profile, which CRM
    // still serves, and inherits nothing from Member. Only CRM breaks.
    expect(ledger).toMatchObject({ compared: 3, unevaluated: [] })
    expect(ledger.dependents.map(({ domain }) => domain.origin)).toEqual([CRM])

    const chain = [deployments.shell1, deployments.archive1, deployments.journal1]
    const journal = await precheckInstall(
      [root(deployments.shell2)],
      chain.map(installedFrom),
      kernel(chain).api,
    )
    // Journal's Page inherits Named's title through Archive's Record: it breaks on Shell, which it
    // reaches only through Archive.
    expect(journal.dependents).toEqual([
      expect.objectContaining({
        domain: { origin: ARCHIVE, revision: schema.revision(ArchiveR1) },
      }),
      {
        domain: { origin: JOURNAL, revision: schema.revision(JournalR1) },
        dependency: SHELL,
        expected: R.shell1,
        actual: R.shell2,
        changes: [{ key: shellTitle.key, kind: 'missing' }],
        issues: [
          issue(
            'property',
            'INHERITED_PROPERTY_MISSING',
            `${schema.resolve(JournalR1).classes.Page.key}/${shellTitle.key}`,
            shellTitle.key,
          ),
        ],
      },
    ])
    expect(journal.indirect).toEqual(new Map([[JOURNAL, [SHELL]]]))
  })

  test('downward through the closure: a transitive dependency is judged by the capabilities declared on it', async () => {
    const installed = [deployments.shell2, deployments.crm1]
    const check = (checked: PrecheckRoot) =>
      precheckInstall([checked], installed.map(installedFrom), kernel(installed).api)
    const ledger = root(deployments.ledger1)

    // Ledger reaches Shell only through CRM and needs nothing of Shell R2 that R1 had.
    expect(await check(ledger)).toMatchObject({ compared: 1, dependencies: [], unevaluated: [] })
    // A release declaring Shell's Member (the SDK builds it only on a direct dependency, the
    // Kernel judges it anywhere in the closure) breaks on Shell R2, which drops it.
    const declaring = deployments.tasks1.document.requirements
    const verdict = await check({
      ...ledger,
      release: { ...ledger.release, requirements: declaring },
    })
    expect(verdict.dependencies).toEqual([
      expect.objectContaining({
        origin: LEDGER,
        dependency: SHELL,
        expected: R.shell1,
        actual: R.shell2,
        changes: [{ key: shellMember.key, kind: 'missing' }],
      }),
    ])
    expect(await check(root(deployments.tasks1))).toMatchObject({
      compared: 1,
      dependencies: [expect.objectContaining({ origin: TASKS, dependency: SHELL })],
    })
  })

  test('a release that lacks something on the closure it was built against is invalid, and nothing else is judged', async () => {
    const installed = [deployments.shell2, deployments.crm1]
    const ledger = root(deployments.ledger1)
    // Ledger was built against Shell R1 through CRM, which has no Badge: its release cannot declare it.
    const verdict = await precheckInstall(
      [
        {
          ...ledger,
          release: { ...ledger.release, requirements: deployments.crm2Badge.document.requirements },
        },
      ],
      installed.map(installedFrom),
      kernel(installed).api,
    )

    expect(verdict).toMatchObject({
      compared: 1,
      invalid: [
        {
          origin: LEDGER,
          issues: [issue('data', 'AUTHORITY_TARGET_UNPROJECTED', shellBadge.key, shellBadge.key)],
        },
      ],
      dependencies: [],
      dependents: [],
    })
  })

  test('a release the Host already serves moves nothing, so nothing is judged', async () => {
    // Shell R2 is installed but missing from the caller's listing, as a builtin or local
    // installation is; Tasks is reinstalled at the very release the Host serves.
    const verdict = await precheckInstall(
      [root(deployments.tasks1)],
      [installedFrom(deployments.tasks1)],
      kernel([deployments.shell2, deployments.tasks1]).api,
    )

    expect(verdict).toMatchObject({ compared: 0, dependencies: [], unevaluated: [] })
  })
})

describe('unexcused: what an older builder admitted, the install does not take away', () => {
  const lacking: Parameters<typeof unexcused>[0][number] = {
    question: 'schema',
    code: 'DV_REF_RESOLVES',
    at: '/classes/Profile/extends/0',
    key: shellMember.key,
    message: `Parent ${shellMember.key} does not resolve exactly.`,
  }
  const other = { ...lacking, at: '/classes/Card/extends/0', key: shellBadge.key }

  test('an issue the Domain has on its own pin and on the Host today is excused', () => {
    expect(unexcused([lacking, other], [lacking], [lacking])).toEqual([other])
    // The same issue, by question, code, place and Key, whatever words describe it.
    expect(unexcused([lacking], [{ ...lacking, message: 'Worded otherwise.' }], [lacking])).toEqual(
      [],
    )
  })

  test('an issue on only one of the two is not', () => {
    // Its pin lacks it, but the Host today does not: the install takes it away.
    expect(unexcused([lacking], [lacking], [])).toEqual([lacking])
    // The Host today lacks it, but its release did not: no builder admitted it.
    expect(unexcused([lacking], [], [lacking])).toEqual([lacking])
    expect(unexcused([lacking], [{ ...lacking, code: 'DV_REF_KIND' }], [lacking])).toEqual([
      lacking,
    ])
  })
})

function crmRegistry(): FakeDomain {
  // A Publication names its deployment and release; Admin keeps no bundle.
  const release = (
    deployment: Built,
  ): Pick<FakeRelease, 'url' | 'releaseDigest' | 'buildDigest'> => ({
    url: deployment.url,
    releaseDigest: deployment.document.digest,
    buildDigest: deployment.document.build.digest,
  })
  const atR1 = { schemaRevision: R.crm1, dependencies: [{ origin: SHELL, revision: R.shell1 }] }
  const atR2 = { schemaRevision: R.crm2, dependencies: [{ origin: SHELL, revision: R.shell2 }] }
  return {
    id: 'domain-crm',
    origin: CRM,
    admins: new Set(['publisher']),
    installers: new Set([INSTALLER]),
    publications: [
      publication('110', '1.1.0', release(deployments.crm1), atR1),
      publication('120', '1.2.0', release(deployments.crm2), atR2),
      publication('125', '1.2.5', release(deployments.crm2), {
        ...atR2,
        yankedAt: '2026-10-04T12:00:00.000Z',
      }),
      publication('130', '1.3.0-rc.1', release(deployments.crm2), atR2),
      publication('140', '1.4.0', release(deployments.crm1), atR1),
    ],
  }
}

function shellRegistry(): FakeDomain {
  return {
    id: 'domain-shell',
    origin: SHELL,
    admins: new Set(['publisher']),
    installers: new Set([INSTALLER]),
    publications: [
      publication(
        '100',
        '1.0.0',
        {
          url: deployments.shell1.url,
          releaseDigest: deployments.shell1.document.digest,
          buildDigest: deployments.shell1.document.build.digest,
        },
        { schemaRevision: R.shell1, dependencies: [] },
      ),
      publication(
        '200',
        '2.0.0',
        {
          url: deployments.shell2.url,
          releaseDigest: deployments.shell2.document.digest,
          buildDigest: deployments.shell2.document.build.digest,
        },
        { schemaRevision: R.shell2, dependencies: [] },
      ),
    ],
  }
}

describe('proposeDependentVersions: the registry names a compatible dependent', () => {
  const broken = {
    domain: { origin: CRM, revision: R.crm1 },
    dependency: SHELL,
    expected: R.shell1,
    actual: R.shell2,
    changes: [{ key: shellMember.key, kind: 'missing' as const }],
    issues: [],
  }

  test('the highest stable, non-yanked Publication built against the new revision, if readable', async () => {
    const propose = (caller: string) =>
      proposeDependentVersions(
        [broken],
        [installedFrom(deployments.crm1)],
        connectAdminRegistry(fakeAdmin({ caller, domains: [crmRegistry()] }).context),
      )

    expect(await propose(INSTALLER)).toEqual([
      {
        origin: CRM,
        kind: 'version',
        version: '1.2.0',
        // 1.2.0 is served by another deployment than the installed CRM: its issuer changes.
        issuer: { from: deployments.crm1.url, to: deployments.crm2.url },
      },
    ])
    expect(await propose('outsider')).toEqual([{ origin: CRM, kind: 'none' }])
  })
})

const io = captureProcess()

/**
 * A SCHEMA_DEPENDENTS_INCOMPATIBLE refusal written by hand in the Kernel's shape for the Shell R2
 * upgrade of the fixture instance. It is not produced by a Kernel: these tests prove what the CLI
 * does around a refusal, not that its verdicts agree with a Kernel's, which a Host run proves.
 */
function handWrittenDependentsRefusal(): ResponseError {
  return new ResponseError(
    4002 as never,
    'Upgrading shell.astrale.ai changes meaning used by installed crm.example.test.',
    INVOCATION,
    {
      code: 'SCHEMA_DEPENDENTS_INCOMPATIBLE',
      details: {
        targets: [{ origin: SHELL, revision: R.shell2 }],
        dependents: [
          {
            domain: { origin: CRM, revision: R.crm1 },
            dependency: SHELL,
            expected: R.shell1,
            actual: R.shell2,
            changes: [{ key: shellMember.key, kind: 'missing' }],
          },
        ],
      },
    },
  )
}

function install(options: {
  readonly installed: readonly Built[]
  readonly served: readonly Built[]
  readonly install?: (request: InstallRequest) => Promise<InstallResult>
  /** `defective`: the registry answers without a proposal for a broken dependent. */
  readonly registry?: 'down' | 'defective'
  /** Installed Domains the Kernel does not show the caller. */
  readonly hidden?: readonly string[]
}) {
  const admin = fakeAdmin({ caller: INSTALLER, domains: [shellRegistry(), crmRegistry()] })
  const { api, reads } = kernel(options.installed, options.hidden)
  const requests: InstallRequest[] = []
  const byUrl = new Map(options.served.map((entry) => [entry.url, entry] as const))
  let registries = 0
  let listing = options.installed.map(installedFrom)
  const session = {
    schema: {
      ...api,
      installed: async () => listing,
      install: async (request: InstallRequest) => {
        requests.push(request)
        if (options.install === undefined) throw handWrittenDependentsRefusal()
        const result = await options.install(request)
        // A committed install lists each root at the deployment it now pins.
        const pinned = request.domains.map((domain) =>
          byUrl.get((domain as { release: { url: string } }).release.url)!,
        )
        const origins = new Set(pinned.map(({ document }) => document.origin))
        listing = [
          ...listing.filter((entry) => !origins.has(entry.origin)),
          ...pinned.map(installedFrom),
        ]
        // The install the call waited for completed with this result.
        const outcome = { kind: 'completed', value: result } as const
        return { execution: 'execution-1', status: { state: 'completed', outcome }, result }
      },
    },
  }
  const deps: Partial<ReferenceInstallDependencies> = {
    createOperationId: () => GENERATED,
    withClientSession: (async (_opts: unknown, action: (context: never) => Promise<unknown>) =>
      action({
        session,
        target: TARGET,
      } as never)) as unknown as ReferenceInstallDependencies['withClientSession'],
    operations: heldOperations(),
    // The fake Kernel answers the whole install at once.
    lifecycle: (() => session.schema) as unknown as ReferenceInstallDependencies['lifecycle'],
    openRegistry: async (_opts, work) => {
      registries += 1
      if (options.registry === 'down') throw new TypeError('Admin answered nonsense.')
      if (options.registry === 'defective') return [] as never
      return work(connectAdminRegistry(admin.context))
    },
    readDeployment: async (url: string) => {
      const entry = byUrl.get(url)
      if (entry === undefined) throw new Error(`GET ${url} failed.`)
      return entry.served
    },
    readBundle: async (release) => {
      const entry = [...byUrl.values()].find(({ document }) => document.digest === release.digest)
      if (entry === undefined) throw new Error('bundle unreadable')
      return entry.bundle
    },
    now: () => 0,
    sleep: async () => {},
  }
  return {
    deps,
    requests,
    reads,
    get registries() {
      return registries
    },
  }
}

describe('install pre-check in the install command ([.69634])', () => {
  test('a breaking Shell install proposes the grouped install with the compatible dependent', async () => {
    const run = install({
      installed: [deployments.shell1, deployments.crm1, deployments.notes1],
      served: [deployments.shell2],
    })

    const output = await human(async () => {
      await expect(
        installByReference(
          [`${SHELL}@2.0`],
          { instance: 'acme', admin: 'admin', allowIssuerChange: [SHELL] },
          run.deps,
        ),
      ).rejects.toThrow('process.exit(1)')
    })

    const all = `${output.lines}\n${output.warnings}`
    expect(all).toContain(`Pre-check: installing ${SHELL}`)
    expect(all).toContain(`breaks installed ${CRM}`)
    // What CRM lacks, in the words of the Kernel's refusal.
    expect(all).toContain(`: ${shellMember.key} missing.`)
    expect(all).toContain(
      `Proposed grouped install: astrale domain install ${SHELL}@2.0.0 ${CRM}@1.2.0 --allow-issuer-change=${SHELL} -i acme --admin admin`,
    )
    expect(all).toContain('the install is sent and the Kernel decides')
    // Advisory: the install is still sent once, and the Kernel's refusal decides.
    expect(run.requests).toHaveLength(1)
    expect(all).toContain('SCHEMA_DEPENDENTS_INCOMPATIBLE')
    expect(all).toContain(
      `The pre-check proposes: astrale domain install ${SHELL}@2.0.0 ${CRM}@1.2.0 --allow-issuer-change=${SHELL} -i acme --admin admin`,
    )
  })

  test('--json: a dependents refusal carries the pre-check beside its own details', async () => {
    const run = install({
      installed: [deployments.shell1, deployments.crm1, deployments.notes1],
      served: [deployments.shell2],
    })

    await expect(
      installByReference(
        [`${SHELL}@2.0.0`],
        { json: true, instance: 'acme', allowIssuerChange: [SHELL] },
        run.deps,
      ),
    ).rejects.toThrow('process.exit(1)')

    const document = io.failure() as {
      error: string
      code: number
      reason: { code: string; details: { dependents: object[] } }
      precheck: {
        dependents: readonly { readonly issues: readonly unknown[] }[]
        proposals: unknown
        command: string
      }
    }
    expect(document.error).toBe('RESPONSE_ERROR')
    expect(document.reason.code).toBe('SCHEMA_DEPENDENTS_INCOMPATIBLE')
    // The pre-check's dependents take the shape of the refusal's own entries, with the issues.
    expect(document.precheck.dependents.map(({ issues: _, ...entry }) => entry)).toEqual(
      document.reason.details.dependents,
    )
    expect(document.precheck.dependents[0]!.issues).toEqual([
      issue('schema', 'DV_REF_RESOLVES', '/classes/Profile/extends/0', shellMember.key),
    ])
    expect(document.precheck.proposals).toEqual([
      {
        origin: CRM,
        kind: 'version',
        version: '1.2.0',
        issuer: { from: deployments.crm1.url, to: deployments.crm2.url },
      },
    ])
    expect(document.precheck.command).toBe(
      `astrale domain install ${SHELL}@2.0.0 ${CRM}@1.2.0 --allow-issuer-change=${SHELL} -i acme`,
    )
  })

  test('a URL install the pre-check passes never opens the registry', async () => {
    const run = install({
      installed: [deployments.shell1, deployments.crm1, deployments.notes1],
      served: [deployments.shell1b],
      install: async () => ({ changed: false, domains: [] }) as unknown as InstallResult,
    })

    await installByReference(
      [deployments.shell1b.url],
      { json: true, allowIssuerChange: [SHELL] },
      run.deps,
    )

    const report = JSON.parse(io.stdout) as {
      precheck: { compared: number; dependents: unknown[] }
    }
    // Shell R1b, CRM and Notes hold on it.
    expect(report.precheck.compared).toBe(3)
    expect(report.precheck.dependents).toEqual([])
    expect(run.registries).toBe(0)
  })

  test('a dependent reached only through another Domain gets no proposal, so no grouped command', async () => {
    const run = install({
      installed: [deployments.shell1, deployments.crm1, deployments.archive1, deployments.journal1],
      served: [deployments.shell2],
    })

    await expect(
      installByReference(
        [deployments.shell2.url],
        { json: true, allowIssuerChange: [SHELL] },
        run.deps,
      ),
    ).rejects.toThrow('process.exit(1)')

    const document = io.failure() as {
      precheck: Record<string, unknown> & { proposals: unknown; command?: string }
    }
    expect(document.precheck.proposals).toEqual([
      // Archive has no Publication in the registry.
      { origin: ARCHIVE, kind: 'none' },
      {
        origin: CRM,
        kind: 'version',
        version: '1.2.0',
        issuer: { from: deployments.crm1.url, to: deployments.crm2.url },
      },
      { origin: JOURNAL, kind: 'indirect', dependencies: [SHELL] },
    ])
    expect(document.precheck.command).toBeUndefined()
    // Journal's Page inherits Shell's Named title through Archive's Record: Journal breaks on Shell
    // although it depends on Archive only. The reach is the CLI's bookkeeping, not part of --json.
    expect(document.precheck).not.toHaveProperty('indirect')
  })

  test('a release invalid on the closure it was built against is named before the Kernel refuses it', async () => {
    // Ledger, built against Shell R1 through CRM, with a release declaring Shell R2's Badge.
    const document = {
      ...deployments.ledger1.document,
      requirements: deployments.crm2Badge.document.requirements,
    }
    const ledger: Built = {
      ...deployments.ledger1,
      url: 'https://ledger-badge.svc.registry-proof.test',
      document,
      served: { ...deployments.ledger1.served, release: document },
    }
    const run = install({
      installed: [deployments.shell2, deployments.crm1],
      served: [ledger],
      install: async () => {
        throw new ResponseError(
          4001 as never,
          `Domain ${LEDGER} is invalid on the closure it was built against.`,
          INVOCATION,
          { code: 'SCHEMA_ARTIFACT_INVALID', details: { phase: 'bundle', origin: LEDGER } },
        )
      },
    })

    const output = await human(async () => {
      await expect(installByReference([ledger.url], {}, run.deps)).rejects.toThrow(
        'process.exit(1)',
      )
    })

    const all = `${output.lines}\n${output.warnings}`
    expect(all).toContain(
      `Pre-check: ${LEDGER} is invalid on the closure it was built against (SCHEMA_ARTIFACT_INVALID): ` +
        `${shellBadge.key} — AUTHORITY_TARGET_UNPROJECTED at ${shellBadge.key}:`,
    )
    expect(all).toContain('the install is sent and the Kernel decides')
    expect(run.requests).toHaveLength(1)
    expect(run.registries).toBe(0)
  })

  test('a refusal the pre-check does not predict is shown without it', async () => {
    const run = install({
      installed: [deployments.shell1, deployments.crm1],
      served: [deployments.shell2],
      install: async () => {
        throw new ResponseError(5001 as never, 'The Host is draining.', INVOCATION, {
          code: 'SERVER_DRAINING',
          details: {},
        })
      },
    })

    await expect(
      installByReference(
        [deployments.shell2.url],
        { json: true, allowIssuerChange: [SHELL] },
        run.deps,
      ),
    ).rejects.toThrow('process.exit(1)')

    const document = io.failure() as Record<string, unknown>
    // The pre-check predicted a dependents refusal, but the Kernel answered something else: no
    // other install is proposed beside a failure this install's own operation id may recover.
    expect(document).toMatchObject({ error: 'RESPONSE_ERROR', reason: { code: 'SERVER_DRAINING' } })
    expect(document).not.toHaveProperty('precheck')
  })

  test.each([
    [
      'without an answering registry',
      'down',
      [{ origin: CRM, kind: 'unread', code: 'REGISTRY_UNAVAILABLE' }],
      2,
    ],
    ['with a defective pre-check', 'defective', [], 0],
  ] as const)(
    '%s the breaking install is still sent, with no proposal',
    async (_name, registry, proposals, compared) => {
      const run = install({
        installed: [deployments.shell1, deployments.crm1],
        served: [deployments.shell2],
        registry,
      })

      await expect(
        installByReference(
          [deployments.shell2.url],
          { json: true, allowIssuerChange: [SHELL] },
          run.deps,
        ),
      ).rejects.toThrow('process.exit(1)')

      const document = io.failure()
      expect(document.reason.code).toBe('SCHEMA_DEPENDENTS_INCOMPATIBLE')
      expect(document.precheck).toMatchObject({ compared, proposals })
      expect(document.precheck).not.toHaveProperty('command')
      expect(run.requests).toHaveLength(1)
    },
  )
})
