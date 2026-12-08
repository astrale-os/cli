/**
 * bundle.ts — assembles the StudioSchemaBundle: runtime IR (PRIMARY) + ts-morph overlay + render
 * fingerprint. Never throws. The Schema is read only with dependencies the state check found
 * readable; otherwise, or when the read fails, the bundle carries the classified failure, and the
 * overlay keeps only what the sources say without a Schema.
 *
 * The state check is the server's (`readPlan`): it knows which installs failed. The read and the
 * assembly (`assembleBundle`) run where the server's engine runs them (`../engine`): in an engine
 * worker, or here with an island process per read. Either way the bundle is the same.
 */
import type { ReadFailure, SchemaIR, StudioSchemaBundle } from '../../shared/contracts/schema'
import type { ReadableDependencies } from '../domain/dependencies'
import type { DomainHandle } from '../domain/registry'
import type { RuntimeExtractResult } from './runtime'
import type { IntrospectionTimer } from './timing'

import { dependencyState, readableDependencies } from '../domain/dependencies'
import { studioSettings } from '../state/settings'
import { withBehaviorClasses } from './behavior/classes'
import { renderFingerprintOf } from './hash'
import { buildOverlay } from './overlay'
import { dependencyFailure } from './read-failure'
import { runtimeExtract } from './runtime'

/**
 * Why a bundle holds no Schema, in one sentence: the read's own failure (its dependencies, its
 * sources, or Studio), or that the Domain left the workspace.
 */
export function unreadSchemaReason(bundle: StudioSchemaBundle | null): string {
  if (bundle === null) return 'The Domain is no longer in the workspace.'
  return bundle.error?.message ?? 'The Schema could not be read.'
}

/** What a Domain's bundle is read from: its Schema, with dependencies found readable, or not. */
export type ReadPlan =
  | { readonly dependencies: ReadableDependencies }
  | { readonly failure: ReadFailure }

/** The fields of a Domain a bundle is assembled from: plain data, for any host to receive. */
export type BundledDomain = Pick<
  DomainHandle,
  'id' | 'root' | 'schemaIndex' | 'schemaDir' | 'schemaDirName'
>

/** Whether the Domain's Schema can be read: the state of its dependencies decides. */
export function readPlan(handle: DomainHandle, timing?: IntrospectionTimer): ReadPlan {
  const state = timing
    ? timing.measureSync('dependencies', () => dependencyState(handle.root))
    : dependencyState(handle.root)
  const dependencies = readableDependencies(handle.root, state)
  return dependencies ? { dependencies } : { failure: dependencyFailure(state) }
}

/** Build a Domain's bundle here, reading its Schema with an island process. */
export async function buildBundle(
  handle: DomainHandle,
  timing?: IntrospectionTimer,
): Promise<StudioSchemaBundle> {
  const plan = readPlan(handle, timing)
  const read: RuntimeExtractResult =
    'dependencies' in plan
      ? await (timing
          ? timing.measure('runtime-extract', () => islandRead(handle, plan.dependencies))
          : islandRead(handle, plan.dependencies))
      : { ok: false, failure: plan.failure }
  const bundle = assembleBundle(handle, read, timing)
  if (bundle.ir) handle.origin = bundle.ir.domain
  return bundle
}

function islandRead(
  handle: DomainHandle,
  dependencies: ReadableDependencies,
): Promise<RuntimeExtractResult> {
  return runtimeExtract(handle.schemaIndex, dependencies, studioSettings().introspectTimeoutMs)
}

/** The bundle of a Domain whose Schema read answered `read`: the overlay and fingerprint added. */
export function assembleBundle(
  domain: BundledDomain,
  read: RuntimeExtractResult,
  timing?: Pick<IntrospectionTimer, 'measureSync'>,
): StudioSchemaBundle {
  const measured = <T>(phase: 'static-overlay' | 'fingerprint', run: () => T) =>
    timing ? timing.measureSync(phase, run) : run()

  const readIr: SchemaIR | null = read.ok ? read.ir : null
  const schemaRoot = read.ok ? read.root : undefined
  const closure = read.ok ? read.closure : null
  const overlay = measured('static-overlay', () =>
    buildOverlay({
      ir: readIr,
      domainRoot: domain.root,
      schemaDir: domain.schemaDir,
      schemaRoot,
      closure,
    }),
  )
  // the Classes of other Domains the code alone reaches are read as Classes too
  const ir = readIr && withBehaviorClasses(readIr, { overlay, closure })
  const renderFingerprint = measured('fingerprint', () =>
    schemaRoot !== undefined
      ? renderFingerprintOf(schemaRoot)
      : ir
        ? renderFingerprintOf(ir)
        : 'sha-none',
  )

  return {
    domainId: domain.id,
    renderFingerprint,
    schemaMode: read.ok ? read.schemaMode : 'unavailable',
    ...(read.ok && read.revision !== null ? { schemaRevision: read.revision } : {}),
    ir,
    ...(schemaRoot === undefined ? {} : { schemaRoot }),
    ...(read.ok && read.closure !== null ? { schemaClosure: read.closure } : {}),
    overlay,
    schemaDir: domain.schemaDirName,
    error: read.ok ? null : read.failure,
    extractedAt: new Date().toISOString(),
  }
}
