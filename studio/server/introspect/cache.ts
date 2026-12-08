/**
 * The per-domain bundle and anatomy, computed once so API reads and the file-watcher share
 * one value. Watchers invalidate on change; the next read rebuilds and re-broadcasts.
 *
 * A bundle is also persisted to `.domain-studio/.cache/schema-bundle.json` under a key that
 * digests everything it is derived from (`inputs.ts`). A persisted bundle is read only under the
 * same key and entry version; every build whose inputs held still while it ran replaces it; a
 * failed one stands for `FAILED_BUNDLE_TTL_MS` at most, in memory or on disk.
 *
 * In memory, each Domain has a generation, which every invalidation of its bundle moves on: a
 * build is kept only when no invalidation came while it ran and its inputs read the same after it
 * as before, so a bundle read from files that changed under it is never held as current.
 */
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'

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
import { asFiniteNumber, asJsonRecord, asString, asStringRecord } from '../../shared/json'
import { diskDependencyState } from '../domain/dependencies'
import { getDomain, type DomainHandle } from '../domain/registry'
import { studioSettings } from '../state/settings'
import { readJson, writeJson, writeState } from '../state/store'
import { buildAnatomy } from './anatomy'
import { buildBundle } from './bundle'
import { isCanonicalDomainSchemaV1 } from './canonical-schema'
import { invalidateClientPackage, resolveClientPackage } from './client-package'
import { buildDatasets } from './datasets'
import { extractionDigest } from './extraction-digest'
import {
  bundleInputs,
  decodeKeptDigests,
  keepDigests,
  keptDigestsOf,
  movedComponents,
  type BundleInputComponents,
  type BundleInputs,
  type Reading,
} from './inputs'
import { installedSdkRoot } from './island'
import { decodeReadFailure } from './read-failure'
import { schemaExtractorKey } from './runtime'
import { introspectionScheduler, type ScheduledWork } from './scheduler'
import { decodeSchemaIR } from './schema-ir-json'
import { IntrospectionTimer, introspectionTimings, recordIntrospectionPhase } from './timing'

const bundles = new Map<string, StudioSchemaBundle>()

/**
 * The keys a Domain's inputs read as for every bundle and Datasets answer since the watcher last
 * announced a change (`invalidateIfMoved`): held or handed out, finished or still being read. A
 * read that straddles a change leaves the key from before it and the key from after. The set starts
 * from the key the inputs read as when that announcement went out, since every client then reads
 * again.
 */
const answeredKeys = new Map<string, Set<string>>()

function answered(id: string, ...keys: string[]): void {
  let held = answeredKeys.get(id)
  if (!held) answeredKeys.set(id, (held = new Set()))
  for (const key of keys) held.add(key)
}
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
  /** The Domain's generation when it was asked for: a reader of a later one does not join it. */
  readonly generation: number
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
/** The file digests the last reading of a Domain's inputs kept, for the next process (`inputs.ts`). */
const KEPT_DIGESTS_FILE = '.cache/input-digests.json'
/**
 * Bump whenever extraction or the overlay can produce a DIFFERENT answer from the same sources
 * and the change lies outside the sources `extraction-digest.ts` digests: the key moves on its
 * own with those, wherever the Studio runs, the standalone included.
 * v8: source locations include registered Policies and Views.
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
 * v19: the overlay is the SDK's behavior data (`@astrale-os/sdk/analysis`), quoted from the
 * sources; Kernel calls are the session operations a handler reaches.
 * v20: a callable carries the triggers its contract declares, each schedule with its calendar.
 * v21: the overlay carries the environment the Runtime declares.
 * v22: the source spans carry where each rule is written, by its site (`class.<Name>#read`).
 * v23: the overlay carries what the Domain's release requires: its Roles and scopes.
 * v24: the key covers every authored file under the Domain root, the packages it links, and the
 * configuration above it; the entry keeps each input's digest.
 */
const BUNDLE_CACHE_VERSION = 24

interface BundleCacheEntry {
  version: number
  key: string
  /** Each input's digest when the bundle was read: a later miss can say which one moved. */
  inputs?: BundleInputComponents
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
      return PRECONDITION_TERMS.has(String(part?.term)) && isOptionalString(part?.text)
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

const INPUT_COMPONENTS: ReadonlyArray<keyof BundleInputComponents> = [
  'format',
  'studio',
  'extractor',
  'sources',
  'linked',
  'config',
  'installed',
]

function decodeInputs(value: unknown): BundleInputComponents | undefined {
  const record = asStringRecord(value)
  return record && INPUT_COMPONENTS.every((name) => typeof record[name] === 'string')
    ? (record as unknown as BundleInputComponents)
    : undefined
}

export function decodeBundleCacheEntry(value: unknown): BundleCacheEntry | undefined {
  const record = asJsonRecord(value)
  const version = asFiniteNumber(record?.version)
  const key = asString(record?.key)
  const inputs = decodeInputs(record?.inputs)
  const bundle = decodeBundle(record?.bundle)
  return version !== undefined && key !== undefined && bundle
    ? { version, key, ...(inputs ? { inputs } : {}), bundle }
    : undefined
}

function realPathOf(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/**
 * What the install says of a Domain: whether its Schema may be read at all, and with what
 * (installed as pinned, missing, stale), and the SDK the extractor admits it with (absent,
 * installed, reinstalled, bumped).
 */
function installedFacts(root: string): string {
  const sdk = installedSdkRoot(root)
  let manifest = 'none'
  if (sdk !== null) {
    try {
      manifest = `${realPathOf(sdk)}\0${createHash('sha256')
        .update(readFileSync(join(sdk, 'package.json')))
        .digest('hex')}`
    } catch {
      manifest = `${realPathOf(sdk)}\0unreadable`
    }
  }
  return `dependencies\0${JSON.stringify(diskDependencyState(root))}\0sdk\0${manifest}`
}

/**
 * What a bundle is derived from (`inputs.ts`): the Domain's sources and the packages it links, the
 * configuration and install they resolve through, the extraction of the program that read them
 * and of this Studio, which composes the overlay. Any of them changing gives another key, so an
 * entry never outlives what it was derived from; another build of the same extraction keeps it.
 */
function inputsOf(h: Pick<DomainHandle, 'root' | 'schemaDirName' | 'domainFile'>): BundleInputs {
  takeKeptDigests(h.root)
  const reading: Reading = { files: [], read: 0 }
  const inputs = bundleInputs(
    {
      root: h.root,
      domainFile: h.domainFile,
      format: `domain-studio-bundle-cache-v${BUNDLE_CACHE_VERSION}\0schema-dir:${h.schemaDirName}`,
      // this server composes the overlay; the extractor program reads the Schema
      studio: extractionDigest(),
      extractor: schemaExtractorKey(),
      installed: installedFacts(h.root),
    },
    reading,
  )
  // a reading that kept nothing new leaves what the file holds as true as it was
  if (reading.read > 0) {
    try {
      writeState(h.root, KEPT_DIGESTS_FILE, JSON.stringify(keptDigestsOf(reading.files)))
    } catch {
      // keeping digests must never make a reading fail
    }
  }
  return inputs
}

/** The Domain roots whose kept digests this process has taken. */
const digestsTaken = new Set<string>()

/**
 * A later process reads a Domain's unchanged files no more than the process that kept their
 * digests: each still proves itself by its file's identity on disk at every reading.
 */
function takeKeptDigests(root: string): void {
  if (digestsTaken.has(root)) return
  digestsTaken.add(root)
  const kept = readJson(root, KEPT_DIGESTS_FILE, decodeKeptDigests, null)
  if (kept) keepDigests(kept)
}

export function bundleCacheKey(root: string, schemaDirName: string, domainFile: string): string {
  return inputsOf({ root, schemaDirName, domainFile }).key
}

function readCachedEntry(root: string): BundleCacheEntry | null {
  const entry = readJson(root, BUNDLE_CACHE_FILE, decodeBundleCacheEntry, null)
  return entry && entry.version === BUNDLE_CACHE_VERSION ? entry : null
}

function writeCachedBundle(root: string, inputs: BundleInputs, bundle: StudioSchemaBundle): void {
  try {
    writeJson(root, BUNDLE_CACHE_FILE, {
      version: BUNDLE_CACHE_VERSION,
      key: inputs.key,
      inputs: inputs.components,
      bundle,
    } satisfies BundleCacheEntry)
  } catch {
    // Cache writes must never make schema rendering fail.
  }
}

// ─── Generations and linked packages ─────────────────────────────────────────

const generations = new Map<string, number>()
const generationOf = (id: string): number => generations.get(id) ?? 0

/** The real folders of the packages each Domain links, as its last reading of its inputs found. */
const linked = new Map<string, readonly string[]>()
const linkListeners = new Set<(id: string, roots: readonly string[]) => void>()

/** The packages a Domain links, whose every change changes its bundle. */
export function linkedRootsOf(id: string): readonly string[] {
  return linked.get(id) ?? []
}

/** Calls `listener` each time a Domain is found to link other packages than before. */
export function onLinkedRoots(
  listener: (id: string, roots: readonly string[]) => void,
): () => void {
  linkListeners.add(listener)
  return () => linkListeners.delete(listener)
}

function noteLinkedRoots(id: string, roots: readonly string[]): void {
  const before = linked.get(id) ?? []
  if (before.length === roots.length && before.every((root, at) => root === roots[at])) return
  linked.set(id, roots)
  for (const listener of linkListeners) listener(id, roots)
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
  if (!rebuild && running?.generation === generationOf(id)) {
    if (priority === 'reader') running.work.promote()
    return await running.work.promise
  }

  const timing = new IntrospectionTimer(id)
  const generation = generationOf(id)
  const work = introspectionScheduler.schedule(
    priority,
    async (): Promise<StudioSchemaBundle> => {
      try {
        // an invalidation before this point is in what the inputs read now
        const startedIn = generationOf(id)
        const before = timing.measureSync('cache-key', () => inputsOf(h))
        answered(id, before.key)
        noteLinkedRoots(id, before.linkedRoots)
        if (!rebuild) {
          const entry = timing.measureSync('cache-read', () => readCachedEntry(h.root))
          if (entry?.key === before.key && stillStands(entry.bundle)) {
            const cached = entry.bundle
            if (cached.ir) h.origin = cached.ir.domain
            bundles.set(id, cached)
            timing.finish('disk-cache')
            return cached
          }
          if (entry?.inputs && process.env.DOMAIN_STUDIO_TIMINGS === '1') {
            const moved = movedComponents(entry.inputs, before.components)
            console.log(`    timing ${id} cache-miss moved=${moved.join(',') || 'none'}`)
          }
        }
        const bundle = await buildBundle(h, timing)
        const after = timing.measureSync('cache-key', () => inputsOf(h))
        noteLinkedRoots(id, after.linkedRoots)
        answered(id, before.key, after.key)
        // read from files that changed under it, it is answered once and kept nowhere
        const settled = after.key === before.key
        if (settled && generationOf(id) === startedIn) bundles.set(id, bundle)
        if (settled)
          timing.measureSync('cache-write', () => writeCachedBundle(h.root, after, bundle))
        else if (process.env.DOMAIN_STUDIO_TIMINGS === '1') {
          const moved = movedComponents(before.components, after.components)
          console.log(`    timing ${id} unsettled moved=${moved.join(',')}`)
        }
        timing.finish('built')
        return bundle
      } catch (error) {
        timing.fail()
        throw error
      }
    },
    (waitMs) => timing.start(waitMs),
  )

  const current = { work, timing, generation }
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
  if (bundle?.error) notify({ type: 'compile-error', domainId: id })
  notify({ type: 'schema-diff', domainId: id })
  notify({ type: 'anatomy-diff', domainId: id })
}

export function introspectionStatus(): IntrospectionStatus {
  return { domains: introspectionTimings() }
}

export async function getAnatomy(id: string): Promise<DomainAnatomy | null> {
  const h = getDomain(id)
  if (!h) return null

  // Anatomy contains the bundle's canonical Views. Reuse it only while the exact
  // bundle generation that produced it still stands; a transient extraction
  // failure may expire and heal without any file-watcher invalidation.
  const heldBundle = bundles.get(id)
  const heldAnatomy = anatomies.get(id)
  if (heldBundle && stillStands(heldBundle) && heldAnatomy?.bundle === heldBundle) {
    return heldAnatomy.value
  }

  const [client, bundle] = await Promise.all([resolveClientPackage(h.root), getBundle(id)])
  // Concurrent anatomy readers can both have joined the same bundle build. Let
  // the first projection win instead of repeating the synchronous source walk.
  const current = anatomies.get(id)
  if (current?.bundle === bundle) return current.value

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
              schemaRoot: bundle.schemaRoot,
              closure: bundle.schemaClosure,
              ...(bundle.overlay.views ? { views: bundle.overlay.views } : {}),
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

export async function getDatasets(id: string): Promise<StudioDatasets | null> {
  const h = getDomain(id)
  if (!h) return null
  const held = datasets.get(id)
  if (held) return held
  const run = getBundle(id).then(async (bundle) => {
    // Datasets evaluate the Domain's files again: keyed before and after, like its bundle
    const before = inputsOf(h).key
    answered(id, before)
    const read = await buildDatasets(h, bundle, studioSettings().introspectTimeoutMs)
    const after = inputsOf(h).key
    answered(id, before, after)
    // read from files that changed under them, they are answered once and kept nowhere
    if (after !== before && datasets.get(id) === run) datasets.delete(id)
    return read
  })
  datasets.set(id, run)
  return run
}

export function invalidateDatasets(id: string): void {
  datasets.delete(id)
}

/**
 * Something changed where a Domain is read from. If its inputs still read as the one key that every
 * answer since the last announcement was read with, nothing any answer was read from changed (a
 * file written and renamed away again, or rewritten as it was), and every answer stands. Otherwise
 * its bundle, anatomy and Datasets are dropped, and the caller announces it. Returns whether they
 * were dropped.
 */
export function invalidateIfMoved(id: string): boolean {
  const h = getDomain(id)
  const key = h ? inputsOf(h).key : undefined
  const keys = answeredKeys.get(id)
  if (key !== undefined && keys?.size === 1 && keys.has(key)) return false
  invalidate(id, 'all')
  if (key === undefined) answeredKeys.delete(id)
  else answeredKeys.set(id, new Set([key]))
  return true
}

export function invalidate(id: string, what: 'schema' | 'anatomy' | 'all'): void {
  if (what !== 'anatomy') {
    generations.set(id, generationOf(id) + 1)
    bundles.delete(id)
    datasets.delete(id)
  }
  if (what !== 'schema') {
    anatomies.delete(id)
    const domain = getDomain(id)
    if (domain) invalidateClientPackage(domain.root)
  }
}
