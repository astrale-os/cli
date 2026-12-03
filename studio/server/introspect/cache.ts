/**
 * The per-domain bundle and anatomy, computed once so API reads and the file-watcher share
 * one value. Watchers invalidate on change; the next read rebuilds and re-broadcasts.
 *
 * A bundle is also persisted to `.domain-studio/.cache/schema-bundle.json` under a key that
 * digests everything it is derived from (`bundleCacheKey`). A persisted bundle is read only
 * under the same key and entry version; every build whose inputs held still while it ran
 * replaces it; a failed one stands for `FAILED_BUNDLE_TTL_MS` at most, in memory or on disk.
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

import type {
  IntrospectionPriority,
  IntrospectionStatus,
  StudioEvent,
} from '../../shared/contracts/runtime'
import type {
  DefinitionEffectKind,
  DefinitionPreconditionKind,
  PreconditionTermName,
  DomainAnatomy,
  SchemaOverlay,
  StudioDatasets,
  StudioSchemaBundle,
} from '../../shared/contracts/schema'

import { isSchemaRevision } from '../../shared/contracts/schema'
import { diskDependencyState } from '../domain/dependencies'
import { getDomain } from '../domain/registry'
import { asFiniteNumber, asJsonRecord, asString } from '../json'
import { hashAnatomyFiles } from '../state/baseline'
import { studioSettings } from '../state/settings'
import { readJson, writeJson } from '../state/store'
import { buildAnatomy } from './anatomy'
import { buildBundle, dependencyOrigins } from './bundle'
import { isCanonicalDomainSchemaV1 } from './canonical-schema'
import { invalidateClientPackage, resolveClientPackage } from './client-package'
import { buildDatasets } from './datasets'
import { installedSdkRoot } from './island'
import { decodeReadFailure } from './read-failure'
import { schemaExtractorCommand } from './runtime'
import { introspectionScheduler, type ScheduledWork } from './scheduler'
import { decodeSchemaIR } from './schema-ir-json'
import { IntrospectionTimer, introspectionTimings, recordIntrospectionPhase } from './timing'

const bundles = new Map<string, StudioSchemaBundle>()
/**
 * The build a caller can JOIN instead of starting a second one.
 *
 * `bundles` only ever holds a finished bundle, and opening the studio asks for
 * `/bundle` and `/anatomy` at once while the boot may still be indexing the
 * same domain: without this, each would bundle the identical sources itself.
 */
interface RunningBundle {
  readonly work: ScheduledWork<StudioSchemaBundle>
  readonly timing: IntrospectionTimer
}

const building = new Map<string, RunningBundle>()
interface AnatomyCacheEntry {
  /** Exact bundle generation whose canonical Views were projected into this anatomy. */
  bundle: StudioSchemaBundle | null
  value: Promise<DomainAnatomy>
}
const anatomies = new Map<string, AnatomyCacheEntry>()
/** Demo Datasets, extracted on demand; they follow the bundle (revision) and the tests/ tree. */
const datasets = new Map<string, Promise<StudioDatasets>>()

const BUNDLE_CACHE_FILE = '.cache/schema-bundle.json'
/**
 * Bump whenever extraction or the overlay can produce a DIFFERENT answer from the
 * same sources. The key below hashes the domain's files and this server's own
 * sources — but a shipped standalone has no sources on disk to hash, so there the
 * version is the only thing that can retire a bundle a newer Studio would compose
 * differently. v8: source locations include registered Policies and Views.
 * v9: a handler link's wiring file is its declaring module, not the handler's.
 * v10: dependency admission uses the inspected SDK's canonical compatibility owner.
 * v11: the overlay reads Query/Mutation definitions, the runtime's Integrations, and what
 * each handler reaches of them.
 * v12: the overlay reads both definition forms, what each definition does to which Class, and
 * where the reading cannot tell.
 * v13: an admitted bundle carries its root's dependency closure.
 * v14: a Mutation definition carries the preconditions its `build` states.
 * v15: a precondition carries the conditions and loops it is stated under.
 * v16: a definition carries its input: each field its type declares and what `build` compares it
 * with.
 * v17: a Schema is read only with dependencies installed as pinned; a failure is classified
 * (`ReadFailure`), and `depsInstalled`/`extractedBy` are gone.
 * v18: a callable carries whether its contract is durable and whether a schedule starts it.
 */
const BUNDLE_CACHE_VERSION = 18
const LOCKFILES = ['bun.lock', 'pnpm-lock.yaml', 'package-lock.json', 'yarn.lock']
const TOOL_INPUTS = [
  'introspect/cache.ts',
  'domain/registry.ts',
  'domain/dependencies.ts',
  'introspect/read-failure.ts',
  'introspect/bundle.ts',
  'introspect/runtime.ts',
  'introspect/extractor.ts',
  'introspect/island.ts',
  'introspect/canonical-schema.ts',
  'introspect/dependency-footprint.ts',
  'introspect/overlay.ts',
  'introspect/hash.ts',
  'state/baseline.ts',
  '../shared/contracts/schema.ts',
  '../shared/contracts/dependencies.ts',
  '../shared/schema/identity.ts',
]
/** Directories whose every module reads sources into the bundle: a new reader is keyed too. */
const TOOL_INPUT_DIRS = ['introspect/source-overlay']

/** The tool inputs as server-relative paths; none where the sources are not on disk. */
function toolInputs(serverRoot: string): string[] {
  const modules = TOOL_INPUT_DIRS.flatMap((dir) => {
    try {
      return readdirSync(join(serverRoot, dir))
        .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
        .sort()
        .map((name) => `${dir}/${name}`)
    } catch {
      return []
    }
  })
  return [...TOOL_INPUTS, ...modules]
}

interface BundleCacheEntry {
  version: number
  key: string
  bundle: StudioSchemaBundle
}

function isSourceGap(value: unknown): boolean {
  const record = asJsonRecord(value)
  return (
    typeof record?.file === 'string' &&
    asFiniteNumber(record.line) !== undefined &&
    typeof record.reason === 'string'
  )
}

/** Absent, or a list whose every item is `item`. */
function isOptionalList(value: unknown, item: (value: unknown) => boolean): boolean {
  return value === undefined || (Array.isArray(value) && value.every(item))
}

function isHandlerLink(value: unknown): boolean {
  const record = asJsonRecord(value)
  return (
    typeof record?.owner === 'string' &&
    ['class', 'function'].includes(String(record.ownerKind)) &&
    ['action', 'workflow'].includes(String(record.kind)) &&
    typeof record.method === 'string' &&
    typeof record.static === 'boolean' &&
    typeof record.implemented === 'boolean' &&
    isOptionalList(record.integrationGaps, isSourceGap)
  )
}

const EFFECT_KINDS: ReadonlySet<string> = new Set<DefinitionEffectKind>([
  'create',
  'update',
  'delete',
  'transition',
  'expect',
  'read',
])

const PRECONDITION_KINDS: ReadonlySet<string> = new Set<DefinitionPreconditionKind>([
  'node',
  'edge',
  'none',
  'exists',
  'count',
  'unchanged',
  'query',
])
const PRECONDITION_TERMS: ReadonlySet<string> = new Set<PreconditionTermName>([
  'node',
  'source',
  'target',
  'slug',
  'equals',
  'absent',
  'props',
  'range',
  'bounds',
  'ids',
  'query',
])

function isDefinitionPrecondition(value: unknown): boolean {
  const record = asJsonRecord(value)
  return (
    PRECONDITION_KINDS.has(String(record?.kind)) &&
    Array.isArray(record?.classes) &&
    record.classes.every((name) => typeof name === 'string') &&
    isOptionalString(record.name) &&
    Array.isArray(record.terms) &&
    record.terms.every((term) => {
      const part = asJsonRecord(term)
      return PRECONDITION_TERMS.has(String(part?.term)) && typeof part?.text === 'string'
    }) &&
    typeof record.file === 'string' &&
    asFiniteNumber(record.line) !== undefined &&
    isOptionalString(record.gap)
  )
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string'
}

function isDefinitionEffect(value: unknown): boolean {
  const record = asJsonRecord(value)
  return (
    EFFECT_KINDS.has(String(record?.kind)) &&
    typeof record?.class === 'string' &&
    typeof record.verb === 'string' &&
    typeof record.file === 'string' &&
    asFiniteNumber(record.line) !== undefined &&
    [record.property, record.from, record.event, record.to].every(isOptionalString) &&
    (record.role === undefined || record.role === 'root' || record.role === 'traverse')
  )
}

function isDefinitionLink(value: unknown): boolean {
  const record = asJsonRecord(value)
  return (
    (record?.kind === 'query' || record?.kind === 'mutation') &&
    typeof record.id === 'string' &&
    typeof record.file === 'string' &&
    asFiniteNumber(record.line) !== undefined &&
    Array.isArray(record.classes) &&
    record.classes.every((name) => typeof name === 'string') &&
    isOptionalString(record.name) &&
    isOptionalString(record.doc) &&
    isOptionalList(record.effects, isDefinitionEffect) &&
    isOptionalList(record.preconditions, isDefinitionPrecondition) &&
    isOptionalList(record.gaps, isSourceGap)
  )
}

function isSourceSpan(value: unknown): boolean {
  const record = asJsonRecord(value)
  return (
    typeof record?.file === 'string' &&
    asFiniteNumber(record.startLine) !== undefined &&
    asFiniteNumber(record.endLine) !== undefined &&
    (record.doc === undefined || typeof record.doc === 'string')
  )
}

function decodeOverlay(value: unknown): SchemaOverlay | undefined {
  const record = asJsonRecord(value)
  const handlerLinks = record?.handlerLinks
  const sourceSpans = asJsonRecord(record?.sourceSpans)
  if (
    !Array.isArray(handlerLinks) ||
    !handlerLinks.every(isHandlerLink) ||
    !Array.isArray(record?.definitions) ||
    !record.definitions.every(isDefinitionLink) ||
    !Array.isArray(record?.integrations) ||
    !sourceSpans ||
    !Object.values(sourceSpans).every(isSourceSpan)
  ) {
    return undefined
  }
  return record as unknown as SchemaOverlay
}

function decodeBundle(value: unknown): StudioSchemaBundle | undefined {
  const record = asJsonRecord(value)
  if (!record) return undefined
  const domainId = asString(record.domainId)
  const renderFingerprint = asString(record.renderFingerprint)
  const schemaMode = (['canonical-admitted', 'canonical-preview', 'unavailable'] as const).find(
    (candidate) => candidate === record.schemaMode,
  )
  const ir = record.ir === null ? null : decodeSchemaIR(record.ir)
  const overlay = decodeOverlay(record.overlay)
  const extractedAt = asString(record.extractedAt)
  if (
    !domainId ||
    renderFingerprint === undefined ||
    !schemaMode ||
    ir === undefined ||
    !overlay ||
    !extractedAt
  ) {
    return undefined
  }
  const schemaRevision = record.schemaRevision
  if (schemaRevision !== undefined && !isSchemaRevision(schemaRevision)) return undefined
  if (
    schemaMode === 'canonical-admitted' &&
    (!isSchemaRevision(schemaRevision) || !isCanonicalDomainSchemaV1(record.schemaRoot))
  ) {
    return undefined
  }
  const schemaClosure = record.schemaClosure
  if (
    schemaClosure !== undefined &&
    (schemaMode !== 'canonical-admitted' ||
      !Array.isArray(schemaClosure) ||
      !schemaClosure.every(isCanonicalDomainSchemaV1))
  ) {
    return undefined
  }
  const error =
    record.error === undefined || record.error === null
      ? record.error
      : decodeReadFailure(record.error)
  if (error === undefined && record.error !== undefined) return undefined
  return {
    domainId,
    renderFingerprint,
    schemaMode,
    ...(schemaRevision === undefined ? {} : { schemaRevision }),
    ir,
    ...(record.schemaRoot === undefined ? {} : { schemaRoot: record.schemaRoot }),
    ...(schemaClosure === undefined ? {} : { schemaClosure }),
    overlay,
    ...(error === undefined ? {} : { error }),
    extractedAt,
  }
}

export function decodeBundleCacheEntry(value: unknown): BundleCacheEntry | undefined {
  const record = asJsonRecord(value)
  const version = asFiniteNumber(record?.version)
  const key = asString(record?.key)
  const bundle = decodeBundle(record?.bundle)
  return version !== undefined && key !== undefined && bundle ? { version, key, bundle } : undefined
}

function hashFileIfPresent(hash: ReturnType<typeof createHash>, label: string, file: string): void {
  try {
    if (!existsSync(file)) return
    hash.update(`${label}\0`)
    hash.update(readFileSync(file))
    hash.update('\0')
  } catch {
    hash.update(`${label}\0unreadable\0`)
  }
}

function realPathOf(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/** A program file as it is on disk: where it resolves, its size and its modification time. */
function hashProgramFile(hash: ReturnType<typeof createHash>, label: string, part: string): void {
  if (!isAbsolute(part)) return void hash.update(`${label}\0${part}\0`)
  try {
    const stat = statSync(part)
    hash.update(`${label}\0${realPathOf(part)}\0${stat.size}\0${stat.mtimeMs}\0`)
  } catch {
    hash.update(`${label}\0${part}\0missing\0`)
  }
}

/**
 * The lockfiles that pin what a Domain's imports resolve to: those of the nearest directory,
 * from the Domain up, that has any (a workspace package is pinned by its workspace's lockfile).
 */
function governingLockfiles(root: string): string[] {
  for (let directory = resolve(root); ; directory = dirname(directory)) {
    const found = LOCKFILES.map((file) => join(directory, file)).filter((file) => existsSync(file))
    if (found.length > 0 || dirname(directory) === directory) return found
  }
}

/**
 * What a bundle is derived from, as one digest: the Domain's sources, the extractor program
 * that read them, the SDK and packages they resolve to, and this Studio's own sources. Any
 * of them changing gives another key, so an entry never outlives what it was derived from.
 */
export function bundleCacheKey(root: string, schemaDirName: string, domainFile: string): string {
  const hash = createHash('sha256')
  hash.update(`domain-studio-bundle-cache-v${BUNDLE_CACHE_VERSION}\0`)
  hash.update(`schema-dir:${schemaDirName}\0`)
  // this server's Bun composes the overlay; the extractor program reads the Schema
  hash.update(`bun:${Bun.version}\0`)
  for (const part of schemaExtractorCommand()) hashProgramFile(hash, 'extractor', part)

  const files = hashAnatomyFiles(root, schemaDirName, domainFile)
  for (const [file, digest] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
    hash.update(`${file}\0${digest}\0`)
  }
  for (const file of governingLockfiles(root)) hashFileIfPresent(hash, `lockfile:${file}`, file)
  // whether the Schema may be read at all, and with what: installed as pinned, missing, stale
  hash.update(`dependencies\0${JSON.stringify(diskDependencyState(root))}\0`)
  // the SDK the extractor admits the Schema with: absent, installed, reinstalled, bumped
  const sdk = installedSdkRoot(root)
  if (sdk === null) hash.update('sdk\0none\0')
  else hashFileIfPresent(hash, `sdk:${realPathOf(sdk)}`, join(sdk, 'package.json'))

  const serverRoot = join(import.meta.dir, '..')
  for (const file of toolInputs(serverRoot)) {
    const abs = join(serverRoot, file)
    hashFileIfPresent(hash, `tool:${relative(serverRoot, abs)}`, abs)
  }

  return hash.digest('hex')
}

function readCachedBundle(root: string, key: string): StudioSchemaBundle | null {
  const entry = readJson(root, BUNDLE_CACHE_FILE, decodeBundleCacheEntry, null)
  if (!entry || entry.version !== BUNDLE_CACHE_VERSION || entry.key !== key || !entry.bundle)
    return null
  return entry.bundle
}

function writeCachedBundle(root: string, key: string, bundle: StudioSchemaBundle): void {
  try {
    writeJson(root, BUNDLE_CACHE_FILE, {
      version: BUNDLE_CACHE_VERSION,
      key,
      bundle,
    } satisfies BundleCacheEntry)
  } catch {
    // Cache writes must never make schema rendering fail.
  }
}

/**
 * How long a failed extraction is allowed to stand in for a real one.
 *
 * Everything else here is keyed to the sources and stays valid until they change,
 * which is right for a bundle: it is derived from them. A FAILURE is not — it is a
 * fact about a moment, a machine that was busy, a lock held elsewhere, an extractor
 * that ran out of its deadline. Kept like a success it would leave an empty canvas
 * until someone edited the schema or deleted a cache directory they cannot see;
 * kept for no time at all it would re-run a 20 s extraction on every request of a
 * domain that really is broken. So it stands briefly, and then the next reader
 * tries again — the domain heals itself the moment the cause clears.
 */
const FAILED_BUNDLE_TTL_MS = 60_000

/** A bundle to serve, or a failure old enough to be worth retrying? */
export function stillStands(bundle: StudioSchemaBundle): boolean {
  if (!bundle.error) return true
  const extractedAt = Date.parse(bundle.extractedAt)
  return Number.isFinite(extractedAt) && Date.now() - extractedAt < FAILED_BUNDLE_TTL_MS
}

export async function getBundle(
  id: string,
  rebuild = false,
  /** Startup/search indexing yields to the Domain a reader is actually viewing. */
  priority: IntrospectionPriority = 'reader',
): Promise<StudioSchemaBundle | null> {
  const h = getDomain(id)
  if (!h) return null
  const held = bundles.get(id)
  if (!rebuild && held && stillStands(held)) return held

  // A plain read joins whatever build is already running; a rebuild is a demand
  // for fresh sources, so it starts its own — later readers then join THAT one.
  const running = building.get(id)
  if (!rebuild && running) {
    if (priority === 'reader') {
      running.work.promote()
      running.timing.promote()
    }
    return await running.work.promise
  }

  const timing = new IntrospectionTimer(id, priority)
  const work = introspectionScheduler.schedule(
    id,
    priority,
    async (): Promise<StudioSchemaBundle> => {
      try {
        const keyBefore = timing.measureSync('cache-key', () =>
          bundleCacheKey(h.root, h.schemaDirName, h.domainFile),
        )
        if (!rebuild) {
          const cached = timing.measureSync('cache-read', () => readCachedBundle(h.root, keyBefore))
          if (cached && stillStands(cached)) {
            if (cached.ir) h.origin = cached.ir.domain
            bundles.set(id, cached)
            timing.finish('disk-cache')
            return cached
          }
        }
        const bundle = await buildBundle(h, timing)
        bundles.set(id, bundle)
        const keyAfter = timing.measureSync('cache-key', () =>
          bundleCacheKey(h.root, h.schemaDirName, h.domainFile),
        )
        if (keyAfter === keyBefore) {
          timing.measureSync('cache-write', () => writeCachedBundle(h.root, keyAfter, bundle))
        }
        timing.finish('built')
        return bundle
      } catch (error) {
        timing.fail(error)
        throw error
      }
    },
    (waitMs) => timing.start(waitMs),
  )

  const current = { work, timing }
  building.set(id, current)
  try {
    return await work.promise
  } finally {
    if (building.get(id) === current) building.delete(id)
  }
}

/**
 * Rebuild a domain's bundle from fresh sources and announce the new generation:
 * `resolving` first, the compile error if extraction failed, then the schema and
 * anatomy diffs every client refetches on. Callers invalidate what they need first.
 */
export async function rebuildAndAnnounce(
  id: string,
  notify: (event: StudioEvent) => void,
): Promise<void> {
  notify({ type: 'resolving', domainId: id })
  const bundle = await getBundle(id, true)
  if (bundle?.error) notify({ type: 'compile-error', domainId: id, message: bundle.error.message })
  notify({
    type: 'schema-diff',
    domainId: id,
    renderFingerprint: bundle?.renderFingerprint ?? 'sha-none',
  })
  notify({ type: 'anatomy-diff', domainId: id })
}

export function introspectionStatus(): IntrospectionStatus {
  const queue = introspectionScheduler.snapshot()
  return {
    concurrency: queue.concurrency,
    active: [...queue.active],
    queued: {
      reader: [...queue.queued.reader],
      background: [...queue.queued.background],
    },
    domains: introspectionTimings(),
  }
}

export async function getAnatomy(id: string, rebuild = false): Promise<DomainAnatomy | null> {
  const h = getDomain(id)
  if (!h) return null

  // Anatomy contains the bundle's canonical Views. Reuse it only while the exact
  // bundle generation that produced it still stands; a transient extraction
  // failure may expire and heal without any file-watcher invalidation.
  const heldBundle = bundles.get(id)
  const heldAnatomy = anatomies.get(id)
  if (!rebuild && heldBundle && stillStands(heldBundle) && heldAnatomy?.bundle === heldBundle) {
    return heldAnatomy.value
  }

  const [client, bundle] = await Promise.all([
    resolveClientPackage(h.root, rebuild),
    getBundle(id, rebuild),
  ])
  // Concurrent anatomy readers can both have joined the same bundle build. Let
  // the first projection win instead of repeating the synchronous source walk.
  const current = anatomies.get(id)
  if (!rebuild && current?.bundle === bundle) return current.value

  const anatomy = Promise.resolve().then(() => {
    const started = performance.now()
    const canonicalViews =
      bundle?.ir?.format === 'astrale.dsl' ? (bundle.ir.views ?? {}) : undefined
    const result = buildAnatomy({
      root: h.root,
      schemaDirName: h.schemaDirName,
      clientDir: client.status === 'available' ? client.sourceDir : undefined,
      canonicalViews,
      ...(bundle && canonicalViews
        ? {
            reach: {
              ir: bundle.ir,
              definitions: bundle.overlay.definitions,
              dependencies: dependencyOrigins(bundle.schemaRoot),
            },
          }
        : {}),
    })
    recordIntrospectionPhase(id, 'anatomy', performance.now() - started)
    return result
  })
  anatomies.set(id, { bundle, value: anatomy })
  return anatomy
}

export async function getDatasets(id: string, rebuild = false): Promise<StudioDatasets | null> {
  const h = getDomain(id)
  if (!h) return null
  const held = datasets.get(id)
  if (!rebuild && held) return held
  const run = getBundle(id, rebuild).then((bundle) =>
    buildDatasets(h, bundle, studioSettings().introspectTimeoutMs),
  )
  datasets.set(id, run)
  return run
}

export function invalidateDatasets(id: string): void {
  datasets.delete(id)
}

export function invalidate(id: string, what: 'schema' | 'anatomy' | 'all'): void {
  if (what !== 'anatomy') {
    bundles.delete(id)
    datasets.delete(id)
  }
  if (what !== 'schema') {
    anatomies.delete(id)
    const domain = getDomain(id)
    if (domain) invalidateClientPackage(domain.root)
  }
}
