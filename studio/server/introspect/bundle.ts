/**
 * bundle.ts — assembles the StudioSchemaBundle: runtime IR (PRIMARY) + ts-morph overlay + render
 * fingerprint. Never throws. The Schema is read only with dependencies the state check found
 * readable; otherwise, or when the read fails, the bundle carries the classified failure, with the
 * overlay still computed statically (so anchors/handler-links survive a mid-edit compile break).
 */
import type { SchemaIR, StudioSchemaBundle } from '../../shared/contracts/schema'
import type { DomainHandle } from '../domain/registry'
import type { IntrospectionTimer } from './timing'

import { dependencyState, readableDependencies } from '../domain/dependencies'
import { studioSettings } from '../state/settings'
import { isCanonicalDomainSchemaV1 } from './canonical-schema'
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

export async function buildBundle(
  handle: DomainHandle,
  timing?: IntrospectionTimer,
): Promise<StudioSchemaBundle> {
  const measured = <T>(phase: 'dependencies' | 'static-overlay' | 'fingerprint', run: () => T) =>
    timing ? timing.measureSync(phase, run) : run()
  const measuredAsync = <T>(phase: 'runtime-extract', run: () => Promise<T>) =>
    timing ? timing.measure(phase, run) : run()

  const state = measured('dependencies', () => dependencyState(handle.root))
  const dependencies = readableDependencies(handle.root, state)
  const read = dependencies
    ? await measuredAsync('runtime-extract', () =>
        runtimeExtract(handle.schemaIndex, dependencies, studioSettings().introspectTimeoutMs),
      )
    : ({ ok: false, failure: dependencyFailure(state) } as const)

  const ir: SchemaIR | null = read.ok ? read.ir : null
  const schemaRoot = read.ok ? read.root : undefined
  const overlay = measured('static-overlay', () =>
    buildOverlay({
      ir,
      domainRoot: handle.root,
      schemaDir: handle.schemaDir,
      dependencies: dependencyOrigins(schemaRoot),
    }),
  )
  if (ir) handle.origin = ir.domain
  const renderFingerprint = measured('fingerprint', () =>
    schemaRoot !== undefined
      ? renderFingerprintOf(schemaRoot)
      : ir
        ? renderFingerprintOf(ir)
        : 'sha-none',
  )

  return {
    domainId: handle.id,
    renderFingerprint,
    schemaMode: read.ok ? read.schemaMode : 'unavailable',
    ...(read.ok && read.revision !== null ? { schemaRevision: read.revision } : {}),
    ir,
    ...(schemaRoot === undefined ? {} : { schemaRoot }),
    ...(read.ok && read.closure !== null ? { schemaClosure: read.closure } : {}),
    overlay,
    error: read.ok ? null : read.failure,
    extractedAt: new Date().toISOString(),
  }
}

/** Each dependency alias the Schema declares → its origin, as the sources name them. */
export function dependencyOrigins(root: unknown): Record<string, string> {
  if (!isCanonicalDomainSchemaV1(root)) return {}
  return Object.fromEntries(
    Object.entries(root.dependencies ?? {}).flatMap(([alias, dependency]) =>
      typeof dependency?.origin === 'string' ? [[alias, dependency.origin]] : [],
    ),
  )
}
