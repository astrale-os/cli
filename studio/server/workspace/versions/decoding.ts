/**
 * A Schema this Studio did not build, decoded and projected: a Publication's, or a Domain's
 * installed on an instance. The SDK of one workspace Domain decodes it in the versions island,
 * which checks it is that origin at that Schema revision, admits it and projects it into the same
 * render IR as a workspace Domain's.
 */
import { resolve } from 'node:path'

import type { ReleaseFacts } from '../../../shared/contracts/release'
import type { SchemaIR, SchemaRevision, StudioSchemaBundle } from '../../../shared/contracts/schema'
import type { ServedBehaviorData } from '../../introspect/behavior/read'
import type { VersionsContext } from './context'
import type { ProjectSource } from './island'

import { isSchemaRevision } from '../../../shared/contracts/schema'
import { REGISTRY_STEP_LIMITS_MS } from '../../../shared/contracts/versions'
import { errorMessage } from '../../../shared/error-message'
import { asJsonArray, asJsonRecord } from '../../../shared/json'
import { readableDependencies } from '../../domain/dependencies'
import { studioHost } from '../../host'
import { withBehaviorClasses } from '../../introspect/behavior/classes'
import { servedOverlay } from '../../introspect/behavior/read'
import { renderFingerprintOf } from '../../introspect/hash'
import { introspectionScheduler } from '../../introspect/scheduler'
import { findWorkspaceDomain } from './local'
import { installedSdkVersion } from './sdk'

const ISLAND_TIMEOUT_MS = REGISTRY_STEP_LIMITS_MS.judgement

/** Studio's own checkout, used only when no workspace Domain has an installed SDK. */
const STUDIO_ROOT = resolve(import.meta.dir, '..', '..', '..')

interface DecodingProject {
  root: string
  /** the installed SDK's version */
  sdk: string
  /** the workspace Domain it is installed in; none for Studio's own */
  domainId?: string
}

/**
 * The project whose SDK decodes a Schema of `origin`: the workspace Domain of that origin, else the
 * workspace Domain with the newest installed SDK, else Studio's own. Null when none has one.
 */
export async function decodingProject(
  context: VersionsContext,
  origin: string,
): Promise<DecodingProject | null> {
  // only an SDK installed as its Domain's lockfile pins it decodes anything
  const sdkOf = (root: string) =>
    readableDependencies(root) === null ? null : installedSdkVersion(root)
  const own = await findWorkspaceDomain(context, origin)
  const ownSdk = own ? sdkOf(own.root) : null
  if (own && ownSdk) return { root: own.root, sdk: ownSdk, domainId: own.id }
  const installed = context
    .domains()
    .flatMap((handle) => {
      const sdk = sdkOf(handle.root)
      return sdk === null ? [] : [{ root: handle.root, sdk, domainId: handle.id }]
    })
    .sort(
      (left, right) =>
        newestFirst(left.sdk, right.sdk) || left.domainId.localeCompare(right.domainId),
    )
  if (installed[0]) return installed[0]
  const studioSdk = sdkOf(STUDIO_ROOT)
  return studioSdk === null ? null : { root: STUDIO_ROOT, sdk: studioSdk }
}

function newestFirst(left: string, right: string): number {
  const { compareVersions } = studioHost().registry
  try {
    return compareVersions(right, left)
  } catch {
    return 0
  }
}

/** A Schema projected: its render IR, and the admitted root and closure it is projected from. */
interface ProjectedSchema {
  ir: SchemaIR
  root: Record<string, unknown>
  closure: unknown[]
  revision: SchemaRevision
}

/**
 * `source`, decoded by `project`'s SDK as `origin` at `revision` and projected; why not, said in a
 * few words, when it cannot be.
 */
export async function projectSchema(
  context: VersionsContext,
  project: DecodingProject,
  source: ProjectSource,
  origin: string,
  revision: SchemaRevision,
): Promise<ProjectedSchema | { failed: string }> {
  let answer: unknown
  try {
    answer = await introspectionScheduler.schedule('reader', () =>
      context.island(
        { op: 'project', projectRoot: project.root, source, origin, revision },
        ISLAND_TIMEOUT_MS,
      ),
    ).promise
  } catch (error) {
    answer = {
      ok: false,
      error: { message: errorMessage(error) },
    }
  }
  const document = asJsonRecord(answer)
  const closure = asJsonArray(document?.closure)
  const root = asJsonRecord(document?.root)
  const ir = asJsonRecord(document?.ir) as SchemaIR | undefined
  if (
    document?.ok !== true ||
    document.op !== 'project' ||
    document.revision !== revision ||
    !isSchemaRevision(document.revision) ||
    ir === undefined ||
    root === undefined ||
    closure === undefined
  ) {
    const reason = asJsonRecord(document?.error)?.message
    return {
      failed:
        typeof reason === 'string' ? reason : 'the island answered nothing this Studio can read.',
    }
  }
  return { ir, root, closure, revision: document.revision }
}

/**
 * The bundle of a projected Schema, with the overlay its deployment serves and the release it binds:
 * all of it but where it was read from. A Publication's and an installed Domain's are made alike,
 * so one Schema renders the same in both.
 */
export function servedBundle(
  projected: ProjectedSchema,
  served: ServedBehaviorData,
  origin: string,
  release: ReleaseFacts | undefined,
): Omit<StudioSchemaBundle, 'domainId' | 'extractedAt' | 'installed'> {
  const overlay = servedOverlay(served, { origin, ir: projected.ir })
  return {
    renderFingerprint: renderFingerprintOf({ root: projected.root, overlay, release }),
    schemaMode: 'canonical-admitted',
    schemaRevision: projected.revision,
    ir: withBehaviorClasses(projected.ir, { overlay, closure: projected.closure, release }),
    schemaRoot: projected.root,
    schemaClosure: projected.closure,
    overlay,
    behaviorData: served.behaviorData ? 'read' : 'none',
    error: null,
    ...(release ? { release } : {}),
  }
}
