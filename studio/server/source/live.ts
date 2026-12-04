/**
 * Live: a Domain as one instance runs it, read as the instance's root. Its Schema is the one the
 * instance serves for the installed Domain, decoded and projected as a Publication's is; nothing
 * is read from the Project's code but the Domain's origin, which names it on the instance.
 *
 * What the Schema does not hold yet (functions' handlers, what they read, write and call, the
 * Views' pages) comes only from the Schema extension the instance gives, through `extensions`.
 * Without one, a Live bundle holds the installed Schema alone and says so (`installed.extension`).
 *
 * A projection is kept by instance, origin and Schema revision; what is installed is read again
 * at most every few seconds, so a deployment shows on the next read after it.
 */
import type {
  DomainAnatomy,
  InstanceReadReason,
  SchemaOverlay,
  StudioSchemaBundle,
  ViewInfo,
} from '../../shared/contracts/schema'
import type { VersionsContext } from '../workspace/versions/context'
import type { DomainSource, SourceTarget } from './types'

import { isSchemaRevision } from '../../shared/contracts/schema'
import { liveSource } from '../../shared/contracts/source'
import { KERNEL_DOMAIN_ID, KERNEL_ORIGIN } from '../../shared/contracts/workspace'
import { declaredOrigin } from '../domain/registry'
import {
  type InstanceAnswer,
  type InstalledRevision,
  installedOn,
  installedSchemaOf,
} from '../instances/live'
import { renderFingerprintOf } from '../introspect/hash'
import { remember } from '../reads/limits'
import { decodingProject, projectSchema } from '../workspace/versions/decoding'
import { schemaOnlyAnatomy } from './anatomy'

/** What the Schema does not hold yet, as the instance gives it for one installed revision. */
export interface SchemaExtension {
  overlay: SchemaOverlay
  /** the Views with their pages and what their code reaches */
  views?: ViewInfo[]
}

/**
 * The payload Studio reads beside an installed Schema: the key it is served under in the
 * Domain's extension set, and the versions of it this Studio reads.
 */
export const BEHAVIOR_EXTENSION = { key: 'studio.astrale.ai/behavior', accepts: '^1.0.0' } as const

/**
 * Where Live finds the Schema extension of an installed Domain. None is served by an instance
 * yet: until deployments carry one, every installed Domain reads as its Schema alone (`null`).
 *
 * Once `@astrale-os/sdk/extension` ships, an implementation reads the set the instance serves
 * (`readInstalledExtensions(session.schema, origin)`), takes `BEHAVIOR_EXTENSION` from it
 * (`readExtension(set, key, { accepts })`) and decodes that payload into a `SchemaExtension`;
 * one absent or of a version this Studio does not read is `null`, the Schema alone.
 */
export interface SchemaExtensions {
  read(instance: string, origin: string, revision: string): Promise<SchemaExtension | null>
}

export const NO_EXTENSIONS: SchemaExtensions = { read: async () => null }

/** What Live reads an instance through: the instance's answers, and the SDK that decodes them. */
export interface LiveReads {
  installed(instance: string): Promise<InstanceAnswer<InstalledRevision[]>>
  schema(
    instance: string,
    origin: string,
  ): Promise<InstanceAnswer<{ revision: string; document: { root: unknown; closure: unknown[] } }>>
  versions: () => VersionsContext
  extensions: SchemaExtensions
  now: () => number
}

/** What is installed, read again past this. */
const INSTALLED_MS = 5_000
/** Projections kept, across instances. */
const KEPT = 32

const EMPTY_OVERLAY: SchemaOverlay = {
  handlerLinks: [],
  definitions: [],
  integrations: [],
  sourceSpans: {},
}

/** Live reads of `instance`, every read through `reads`. */
export function createLiveSource(instance: string, reads: LiveReads): DomainSource {
  const ref = liveSource(instance)
  const kept = new Map<string, StudioSchemaBundle>()
  let installed: { at: number; answer: Promise<InstanceAnswer<InstalledRevision[]>> } | undefined

  const installedNow = (fresh: boolean) => {
    if (!installed || fresh || reads.now() - installed.at > INSTALLED_MS)
      installed = { at: reads.now(), answer: reads.installed(instance) }
    return installed.answer
  }

  /** The installed Domain a target names: its origin, and the revision it runs when listed. */
  async function placeOf(
    target: SourceTarget,
    fresh: boolean,
  ): Promise<
    | { origin: string; revision?: string }
    | { failure: InstanceReadReason; message: string; origin?: string }
  > {
    // the Kernel is not listed as installed: the instance serves its Schema all the same
    if (target.kind === 'kernel') return { origin: KERNEL_ORIGIN }
    const origin = target.handle.origin ?? declaredOrigin(target.handle) ?? undefined
    if (origin === undefined)
      return { failure: 'not-installed', message: 'The Domain declares no origin.' }
    const answer = await installedNow(fresh)
    if (!answer.ok) return { failure: answer.reason, message: answer.message, origin }
    const listed = answer.value.find((entry) => entry.origin === origin)
    return listed
      ? { origin, revision: listed.revision }
      : { failure: 'not-installed', message: `${origin} is not installed on ${instance}.`, origin }
  }

  const domainIdOf = (target: SourceTarget) =>
    target.kind === 'kernel' ? KERNEL_DOMAIN_ID : target.handle.id

  function failed(
    target: SourceTarget,
    reason: InstanceReadReason,
    message: string,
    origin: string | undefined,
  ): StudioSchemaBundle {
    return {
      domainId: domainIdOf(target),
      renderFingerprint: renderFingerprintOf({ instance, origin, reason }),
      schemaMode: 'unavailable',
      ir: null,
      overlay: EMPTY_OVERLAY,
      error: { kind: 'instance', reason, message },
      extractedAt: new Date(reads.now()).toISOString(),
      installed: { instance, origin: origin ?? '', extension: 'none' },
    }
  }

  /** The reads running, by Domain: a reader who asks again joins one. */
  const running = new Map<string, Promise<StudioSchemaBundle>>()

  function bundle(target: SourceTarget, fresh: boolean): Promise<StudioSchemaBundle> {
    const id = domainIdOf(target)
    const joined = fresh ? undefined : running.get(id)
    if (joined) return joined
    const answer = read(target, fresh)
    running.set(id, answer)
    const settle = () => {
      if (running.get(id) === answer) running.delete(id)
    }
    void answer.then(settle, settle)
    return answer
  }

  async function read(target: SourceTarget, fresh: boolean): Promise<StudioSchemaBundle> {
    const place = await placeOf(target, fresh)
    if ('failure' in place) return failed(target, place.failure, place.message, place.origin)
    const { origin } = place
    const key = (revision: string) => JSON.stringify([domainIdOf(target), origin, revision])
    const held = place.revision === undefined || fresh ? undefined : kept.get(key(place.revision))
    if (held) return held

    const served = await reads.schema(instance, origin)
    if (!served.ok) {
      const reason = /not found/i.test(served.message) ? 'not-installed' : served.reason
      return failed(target, reason, served.message, origin)
    }
    const { revision, document } = served.value
    if (!isSchemaRevision(revision))
      return failed(target, 'unreadable', 'The instance names no Schema revision.', origin)
    const projectedBefore = fresh ? undefined : kept.get(key(revision))
    if (projectedBefore) return projectedBefore
    const project = await decodingProject(reads.versions(), origin)
    if (project === null)
      return failed(target, 'unreadable', 'No installed @astrale-os/sdk can decode it.', origin)
    const projected = await projectSchema(
      reads.versions(),
      `live:${instance}:${origin}`,
      project,
      { document },
      origin,
      revision,
    )
    if ('failed' in projected) return failed(target, 'unreadable', projected.failed, origin)

    const extension = await reads.extensions.read(instance, origin, revision)
    const value: StudioSchemaBundle = {
      domainId: domainIdOf(target),
      renderFingerprint: renderFingerprintOf({ root: projected.root, overlay: extension?.overlay }),
      schemaMode: 'canonical-admitted',
      schemaRevision: projected.revision,
      ir: projected.ir,
      schemaRoot: projected.root,
      schemaClosure: projected.closure,
      overlay: extension?.overlay ?? EMPTY_OVERLAY,
      error: null,
      extractedAt: new Date(reads.now()).toISOString(),
      installed: { instance, origin, revision, extension: extension ? 'read' : 'none' },
    }
    remember(kept, key(revision), value, KEPT)
    return value
  }

  async function anatomy(target: SourceTarget, fresh: boolean): Promise<DomainAnatomy | null> {
    const place = await placeOf(target, fresh)
    if ('failure' in place) return schemaOnlyAnatomy(place.origin ?? '')
    const extension =
      place.revision === undefined
        ? null
        : await reads.extensions.read(instance, place.origin, place.revision)
    return schemaOnlyAnatomy(place.origin, extension?.views ?? [])
  }

  return {
    ref,
    bundle: (target, read = {}) => bundle(target, read.fresh === true),
    anatomy: (target, read = {}) => anatomy(target, read.fresh === true),
  }
}

/** The instance's own reads, as the Studio's root lease makes them. */
export function instanceReads(versions: () => VersionsContext): LiveReads {
  return {
    installed: installedOn,
    schema: installedSchemaOf,
    versions,
    extensions: NO_EXTENSIONS,
    now: Date.now,
  }
}
