/**
 * A Schema this Studio did not build, decoded and projected: a Publication's, or a Domain's
 * installed on an instance. The SDK of one workspace Domain decodes it in the versions island,
 * which checks it is that origin at that Schema revision, admits it and projects it into the same
 * render IR as a workspace Domain's.
 */
import { resolve } from 'node:path'

import type { SchemaIR, SchemaRevision } from '../../../shared/contracts/schema'
import type { VersionsContext } from './context'
import type { ProjectSource } from './island'

import { compareVersions } from '../../../../src/admin/registry/order'
import { isSchemaRevision } from '../../../shared/contracts/schema'
import { REGISTRY_STEP_LIMITS_MS } from '../../../shared/contracts/versions'
import { readableDependencies } from '../../domain/dependencies'
import { introspectionScheduler } from '../../introspect/scheduler'
import { asJsonArray, asJsonRecord } from '../../json'
import { findWorkspaceDomain } from './local'
import { installedSdkVersion } from './sdk'

const ISLAND_TIMEOUT_MS = REGISTRY_STEP_LIMITS_MS.judgement

/** Studio's own checkout, used only when no workspace Domain has an installed SDK. */
const STUDIO_ROOT = resolve(import.meta.dir, '..', '..', '..')

export interface DecodingProject {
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
  try {
    return compareVersions(right, left)
  } catch {
    return 0
  }
}

/** A Schema projected: its render IR, and the admitted root and closure it is projected from. */
export interface ProjectedSchema {
  ir: SchemaIR
  root: Record<string, unknown>
  closure: unknown[]
  revision: SchemaRevision
}

/**
 * `source`, decoded by `project`'s SDK as `origin` at `revision` and projected; why not, said in a
 * few words, when it cannot be. `label` names the work to the scheduler.
 */
export async function projectSchema(
  context: VersionsContext,
  label: string,
  project: DecodingProject,
  source: ProjectSource,
  origin: string,
  revision: SchemaRevision,
): Promise<ProjectedSchema | { failed: string }> {
  let answer: unknown
  try {
    answer = await introspectionScheduler.schedule(label, 'reader', () =>
      context.island(
        { op: 'project', projectRoot: project.root, source, origin, revision },
        ISLAND_TIMEOUT_MS,
      ),
    ).promise
  } catch (error) {
    answer = {
      ok: false,
      error: { message: error instanceof Error ? error.message : String(error) },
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
