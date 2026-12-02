/**
 * The read-only Kernel Domain. Studio has no Kernel project on disk: it reads the Kernel
 * Schema that a workspace Domain's installed SDK ships, through the same extractor island
 * and the same canonical projection as an authored Domain. The Kernel shown is therefore
 * the exact one that Domain is built against.
 */
import { resolve } from 'node:path'

import type { DomainAnatomy, StudioSchemaBundle } from '../../shared/contracts/schema'
import type { ReadFailure } from '../../shared/contracts/schema'

import { KERNEL_DOMAIN_ID, KERNEL_ORIGIN } from '../../shared/contracts/workspace'
import { readableDependencies, type ReadableDependencies } from '../domain/dependencies'
import { allDomains } from '../domain/registry'
import { studioSettings } from '../state/settings'
import { renderFingerprintOf } from './hash'
import { runtimeExtract } from './runtime'
import { introspectionScheduler } from './scheduler'

/** Studio's own checkout, used only when no workspace Domain's dependencies can be read. */
const STUDIO_ROOT = resolve(import.meta.dir, '..', '..')

const bundles = new Map<string, Promise<StudioSchemaBundle>>()

/**
 * The project whose SDK supplies the Kernel: the first workspace Domain, by id, whose dependencies
 * can be read; Studio's own checkout when none can. Null when nothing can.
 */
function kernelSource(): ReadableDependencies | null {
  const roots = [
    ...allDomains()
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((handle) => handle.root),
    STUDIO_ROOT,
  ]
  for (const root of roots) {
    const dependencies = readableDependencies(root)
    if (dependencies) return dependencies
  }
  return null
}

export function getKernelBundle(): Promise<StudioSchemaBundle> {
  const source = kernelSource()
  const key = source?.domainRoot ?? ''
  const cached = bundles.get(key)
  if (cached) return cached
  const built = introspectionScheduler
    .schedule('kernel', 'reader', () => buildKernelBundle(source))
    .promise.catch((error: unknown) => {
      bundles.delete(key)
      throw error
    })
  bundles.set(key, built)
  return built
}

/** Forget the extracted Kernel, so the next read takes the current workspace SDK. */
export function invalidateKernel(): void {
  bundles.clear()
}

async function buildKernelBundle(source: ReadableDependencies | null): Promise<StudioSchemaBundle> {
  if (source === null) {
    return unavailableBundle({
      kind: 'dependencies',
      message:
        'The Kernel Schema is read with a Domain’s SDK: install the dependencies of a Domain.',
    })
  }
  const result = await runtimeExtract('--kernel', source, studioSettings().introspectTimeoutMs)
  if (!result.ok) {
    return unavailableBundle({
      ...result.failure,
      message: `Kernel Schema unavailable: ${result.failure.message}`,
    })
  }
  const ir = result.ir
  return {
    domainId: KERNEL_DOMAIN_ID,
    renderFingerprint: renderFingerprintOf(result.root ?? ir),
    schemaMode: result.schemaMode,
    ...(result.revision === null ? {} : { schemaRevision: result.revision }),
    ir,
    schemaRoot: result.root,
    ...(result.closure === null ? {} : { schemaClosure: result.closure }),
    // The Kernel has no authored sources here: no handler links, no source spans.
    overlay: { handlerLinks: [], definitions: [], integrations: [], sourceSpans: {} },
    error: null,
    extractedAt: new Date().toISOString(),
  }
}

function unavailableBundle(failure: ReadFailure): StudioSchemaBundle {
  return {
    domainId: KERNEL_DOMAIN_ID,
    renderFingerprint: renderFingerprintOf({ kernel: 'unavailable', reason: failure.message }),
    schemaMode: 'unavailable',
    ir: null,
    overlay: { handlerLinks: [], definitions: [], integrations: [], sourceSpans: {} },
    error: failure,
    extractedAt: new Date().toISOString(),
  }
}

/** The Kernel has no project: no Views, client, env, or integrations to read. */
export function kernelAnatomy(): DomainAnatomy {
  return {
    overview: {
      origin: KERNEL_ORIGIN,
      adapter: 'unknown',
      requires: [],
      astraleDeps: {},
      schemaDir: '',
    },
    views: [],
    client: { shell: [], features: [], routes: {}, present: false },
    env: [],
    detectedIntegrations: [],
  }
}
