/**
 * Test support for the Project level: on-disk projects with a package, a Project definition and
 * a linked (never executed) `astrale-domain`, admitted bundles, and a context whose registry,
 * process runner and island are scripted, with a store of its own unless it is handed one. No test
 * reaches the network or starts a platform command.
 */
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { SchemaRevision, StudioSchemaBundle } from '../../../shared/contracts/schema'
import type {
  PublicationSummary,
  RegistryDomains,
  RegistryIndex,
  Remote,
} from '../../../shared/contracts/versions'
import type { DomainHandle } from '../../domain/registry'
import type { CapturedProcess, ChildOptions } from '../../process'
import type { DiskStore } from '../../reads/disk-store'
import type { VersionsContext } from './context'
import type { IslandRequest } from './island'
import type { BundleWritten, RegistryPort } from './registry/port'

import { createDiskStore } from '../../reads/disk-store'

const roots: string[] = []

/** A distinct, well-formed Schema revision. */
export function revision(seed: string): SchemaRevision {
  const hex = Buffer.from(seed).toString('hex').padEnd(64, '0').slice(0, 64)
  return `sha256:${hex}`
}

export function project(options: {
  id: string
  version?: string
  /** The `environments` literal of `defineProject`; omitted declares none. */
  environments?: string
  sdk?: string | null
  tooling?: boolean
  /** The folder it is made in, as `<within>/<id>`; a temporary folder of its own otherwise. */
  within?: string
}): DomainHandle {
  let root: string
  if (options.within === undefined) {
    root = mkdtempSync(join(tmpdir(), 'studio-versions-'))
    roots.push(root)
  } else {
    root = join(options.within, options.id)
    mkdirSync(root, { recursive: true })
  }
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: `@test/${options.id}`, version: options.version ?? '1.0.0' }),
  )
  const environments =
    options.environments === undefined ? '' : `, environments: ${options.environments}`
  writeFileSync(
    join(root, 'astrale.config.ts'),
    `import { cloudflare } from '@astrale-os/adapter-cloudflare'
import { defineProject } from '@astrale-os/sdk/project'
import domain from './domain.js'
export default defineProject({ domain${environments} })
`,
  )
  if (options.sdk !== null) {
    mkdirSync(join(root, 'node_modules', '@astrale-os', 'sdk'), { recursive: true })
    writeFileSync(
      join(root, 'node_modules', '@astrale-os', 'sdk', 'package.json'),
      JSON.stringify({ name: '@astrale-os/sdk', version: options.sdk ?? '0.6.0-beta.62' }),
    )
  }
  if (options.tooling !== false) {
    mkdirSync(join(root, 'node_modules', '.bin'), { recursive: true })
    const bin = join(root, 'node_modules', '.bin', 'astrale-domain')
    writeFileSync(bin, '#!/bin/sh\nexit 97\n')
    chmodSync(bin, 0o755)
  }
  return {
    id: options.id,
    root,
    configFile: join(root, 'astrale.config.ts'),
    domainFile: join(root, 'domain.ts'),
    schemaDirName: 'schema',
    schemaDir: join(root, 'schema'),
    schemaIndex: join(root, 'schema', 'index.ts'),
  }
}

/** A temporary folder, removed with the projects. */
export function folder(): string {
  const root = mkdtempSync(join(tmpdir(), 'studio-versions-folder-'))
  roots.push(root)
  return root
}

export function disposeProjects(): void {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true })
}

export function admittedBundle(
  id: string,
  origin: string,
  schemaRevision: SchemaRevision,
  dependencies: Record<string, { origin: string; revision: SchemaRevision }> = {},
): StudioSchemaBundle {
  return {
    domainId: id,
    renderFingerprint: `sha-${id}`,
    schemaMode: 'canonical-admitted',
    schemaRevision,
    ir: { domain: origin, classes: {}, functions: {} } as StudioSchemaBundle['ir'],
    schemaRoot: { format: 'astrale.dsl', version: 'v1', origin, dependencies },
    schemaClosure: [],
    overlay: { handlerLinks: [], definitions: [], integrations: [], sourceSpans: {} },
    error: null,
    extractedAt: '2026-11-26T00:00:00.000Z',
  }
}

export function publication(
  version: string,
  schemaRevision: SchemaRevision,
  extra: Partial<PublicationSummary> = {},
): PublicationSummary {
  return {
    version,
    url: `https://${version}.example.test`,
    releaseDigest: `sha256:${'a'.repeat(63)}${version.length}`,
    buildDigest: `sha256:${'b'.repeat(64)}`,
    schemaRevision,
    dependencies: [],
    dirty: false,
    yanked: false,
    publishedAt: '2026-11-20T00:00:00.000Z',
    ...extra,
  }
}

const READ_AT = '2026-11-26T12:00:00.000Z'

/** The registry's index of `origin`, as it answers one. */
export function listed(origin: string, publications: PublicationSummary[]): Remote<RegistryIndex> {
  return { status: 'ok', value: { origin, publications }, readAt: READ_AT }
}

/** A registry read that produced no fact, with the status it stands for. */
export function unanswered(
  status: Exclude<Remote<unknown>['status'], 'ok'>,
  message = `${status} answer`,
  code?: string,
): Remote<never> {
  return { status, message, readAt: READ_AT, ...(code === undefined ? {} : { code }) }
}

export const answered = (stdout: string, stderr = '', exitCode = 0): CapturedProcess => ({
  exitCode,
  stdout,
  stderr,
  timedOut: false,
})

/** What a test's registry answers; a read it does not script fails the test. */
interface ScriptedRegistry {
  index?: (origin: string) => Remote<RegistryIndex> | Promise<Remote<RegistryIndex>>
  bundle?: (
    origin: string,
    version: string,
    file: string,
  ) => Remote<BundleWritten> | Promise<Remote<BundleWritten>>
  domains?: () => Remote<RegistryDomains> | Promise<Remote<RegistryDomains>>
}

/** A registry serving `bytes` as every bundle asked: written where asked, with their digest. */
export function served(
  bytes: string,
): (origin: string, version: string, file: string) => Promise<Remote<BundleWritten>> {
  const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`
  return async (_origin, _version, file) => {
    await writeFile(file, bytes)
    return { status: 'ok', value: { digest, size: Buffer.byteLength(bytes) }, readAt: READ_AT }
  }
}

/** A store of its own on disk, removed with the projects. */
export function diskStore(): DiskStore {
  return createDiskStore({ root: folder(), bound: 64 * 1024 * 1024 })
}

/** Each question the registry was asked: the origins of one `indexes`, a bundle, the Domains. */
type RegistryQuestion = { indexes: string[] } | { bundle: string } | { domains: true }

function scriptedRegistry(script: ScriptedRegistry, asked: RegistryQuestion[]): RegistryPort {
  const unexpected = (what: string): never => {
    throw new Error(`unexpected registry read: ${what}`)
  }
  return {
    async indexes(origins) {
      asked.push({ indexes: [...origins] })
      const index = script.index ?? unexpected
      return new Map(
        await Promise.all(origins.map(async (origin) => [origin, await index(origin)] as const)),
      )
    },
    async bundle(origin, version, file) {
      asked.push({ bundle: `${origin}@${version}` })
      if (!script.bundle) return unexpected('bundle')
      return script.bundle(origin, version, file)
    },
    async domains() {
      asked.push({ domains: true })
      if (!script.domains) return unexpected('domains')
      return script.domains()
    },
  }
}

export interface Recorded {
  registry: RegistryQuestion[]
  run: Array<{ command: string[]; options: ChildOptions }>
  island: IslandRequest[]
  /** Every deployment URL read, in order. */
  deployments: string[]
  /** How many times the Project read announced a new answer. */
  announced: number
}

export function fakeContext(input: {
  domains: DomainHandle[]
  bundles?: Record<string, StudioSchemaBundle | null>
  registry?: ScriptedRegistry
  run?: (command: string[], options: ChildOptions) => CapturedProcess | Promise<CapturedProcess>
  island?: (request: IslandRequest) => unknown
  now?: () => number
  publishing?: boolean
  /** The facts kept on this machine: share one to stand for another Studio process. */
  store?: DiskStore
  /**
   * What deployments serve, by URL: a document, a `Response`, or `unreachable` for no answer. Any
   * other URL answers 404.
   */
  deployments?: Record<string, unknown>
}): { context: VersionsContext; recorded: Recorded } {
  const recorded: Recorded = { registry: [], run: [], island: [], deployments: [], announced: 0 }
  const scratch = mkdtempSync(join(tmpdir(), 'studio-versions-scratch-'))
  roots.push(scratch)
  const context: VersionsContext = {
    registry: scriptedRegistry(input.registry ?? {}, recorded.registry),
    deployment: {
      fetch: async (location) => {
        recorded.deployments.push(location)
        const served = input.deployments?.[location]
        if (served === 'unreachable') throw new TypeError('fetch failed')
        if (served instanceof Response) return served.clone()
        return served === undefined
          ? new Response('not found', { status: 404 })
          : Response.json(served)
      },
      timeoutMs: 1_000,
    },
    run: async (command, options) => {
      recorded.run.push({ command: [...command], options })
      if (!input.run) throw new Error(`unexpected command: ${command.join(' ')}`)
      return input.run([...command], options)
    },
    island: async (request) => {
      recorded.island.push(request)
      if (!input.island) throw new Error('unexpected island run')
      return input.island(request)
    },
    domains: () => input.domains,
    domain: (id) => input.domains.find((handle) => handle.id === id),
    bundle: async (id) => input.bundles?.[id] ?? null,
    store: input.store ?? diskStore(),
    scratch: async () => scratch,
    publishing: () => input.publishing ?? true,
    announce: () => {
      recorded.announced += 1
    },
    now: input.now ?? (() => Date.parse('2026-11-26T12:00:00.000Z')),
  }
  return { context, recorded }
}
