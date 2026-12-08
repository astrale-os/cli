/**
 * Live: a Domain as one instance runs it, read as one reader: the instance's root, or an identity
 * the root views it as (`LiveReader`). Its Schema is the one the instance serves for the installed
 * Domain, decoded and projected as a Publication's is; nothing is read from the Project's code but
 * the Domain's origin, which names it on the instance.
 *
 * What its release binds, serves and asks (`release`) is what the instance recorded when it
 * installed it; its HTTP routes are read from the `release.json` of the deployment a release pin
 * names, and a Domain installed from a local build names none.
 *
 * What the Schema does not hold (functions' handlers, what they read, write and call) comes only
 * from the behavior data the installation's deployment serves (`sdk.astrale.ai/behavior`), through
 * `behavior`, as the environment its Runtime declares does (`sdk.astrale.ai/environment`). Without
 * it, a Live bundle holds the installed Schema and its release facts alone, and says so
 * (`behaviorData`).
 *
 * A projection is kept by instance, origin and Schema revision, whoever read it: a Schema revision
 * names one Schema. What is installed is read again at most every few seconds, so a deployment
 * shows on the next read after it.
 */
import type { LiveReader } from '../../shared/contracts/live'
import type { ReleaseFacts } from '../../shared/contracts/release'
import type {
  DomainAnatomy,
  InstanceReadReason,
  SchemaOverlay,
  StudioSchemaBundle,
} from '../../shared/contracts/schema'
import type { VersionsContext } from '../workspace/versions/context'
import type { DomainSource, SourceTarget } from './types'

import { KERNEL_DOMAIN_ID, KERNEL_ORIGIN } from '../../shared/contracts/project'
import { isSchemaRevision } from '../../shared/contracts/schema'
import { liveSource } from '../../shared/contracts/source'
import { declaredOrigin } from '../domain/registry'
import {
  type InstalledSchemaDocument,
  type InstanceAnswer,
  type InstalledRevision,
  installedBehaviorDataOf,
  installedOn,
  installedSchemaOf,
} from '../instances/live'
import { withBehaviorClasses } from '../introspect/behavior/classes'
import {
  extensionReads,
  NO_BEHAVIOR_DATA,
  servedOverlay,
  type ServedBehaviorData,
} from '../introspect/behavior/read'
import { renderFingerprintOf } from '../introspect/hash'
import { remember } from '../reads/limits'
import { decodingProject, projectSchema } from '../workspace/versions/decoding'
import { schemaOnlyAnatomy } from './anatomy'
import { readRelease, releaseFactsOf } from './release'

/**
 * Where Live finds the behavior data of an installed Domain at its Schema `revision`: those its
 * deployment serves, at a version this Studio reads. None when the Domain is installed from a
 * local build, or its deployment serves none or of another version; `retry` when it could not
 * answer now.
 */
export interface BehaviorReads {
  read(reader: LiveReader, origin: string, revision: string): Promise<ServedBehaviorData>
}

export const NO_BEHAVIOR_READS: BehaviorReads = { read: async () => NO_BEHAVIOR_DATA }

/** What Live reads an instance through: the instance's answers, and the SDK that decodes them. */
export interface LiveReads {
  installed(reader: LiveReader): Promise<InstanceAnswer<InstalledRevision[]>>
  schema(reader: LiveReader, origin: string): Promise<InstanceAnswer<InstalledSchemaDocument>>
  /** the release a deployment serves, admitted only under `releaseDigest` (`readRelease`) */
  release: (place: { url: string; releaseDigest: string }) => ReturnType<typeof readRelease>
  versions: () => VersionsContext
  behavior: BehaviorReads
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

/** Live reads of an instance as `reader`, every read through `reads`. */
export function createLiveSource(reader: LiveReader, reads: LiveReads): DomainSource {
  const { instance } = reader
  const ref = liveSource(instance, reader.as)
  const kept = new Map<string, StudioSchemaBundle>()
  let installed: { at: number; answer: Promise<InstanceAnswer<InstalledRevision[]>> } | undefined

  const installedNow = (fresh: boolean) => {
    if (!installed || fresh || reads.now() - installed.at > INSTALLED_MS)
      installed = { at: reads.now(), answer: reads.installed(reader) }
    return installed.answer
  }

  /**
   * The installed Domain a target names: its origin, and, when listed, the revision it runs and
   * what the installation pins.
   */
  async function placeOf(
    target: SourceTarget,
    fresh: boolean,
  ): Promise<
    | { origin: string; listed?: InstalledRevision }
    | { failure: InstanceReadReason; message: string; origin?: string }
  > {
    // the Kernel is not listed as installed: the instance serves its Schema all the same
    if (target.kind === 'kernel') return { origin: KERNEL_ORIGIN }
    const origin = originOf(target)
    if (origin === undefined)
      return { failure: 'no-origin', message: 'Studio can’t read the origin this Domain declares.' }
    const answer = await installedNow(fresh)
    if (!answer.ok) return { failure: answer.reason, message: answer.message, origin }
    // the Kernel lists only what a deployment pins: one it does not list is asked for by origin,
    // and only that answer says whether it is installed
    return { origin, listed: answer.value.find((entry) => entry.origin === origin) }
  }

  /** The origin that names a target's Domain on the instance. */
  const originOf = (target: SourceTarget) =>
    target.kind === 'kernel'
      ? KERNEL_ORIGIN
      : (target.handle.origin ?? declaredOrigin(target.handle) ?? undefined)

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
      installed: { instance, origin: origin ?? '' },
      behaviorData: 'none',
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
    const { origin, listed } = place
    const key = (revision: string) =>
      JSON.stringify([domainIdOf(target), origin, revision, listed?.pin ?? null])
    const held = listed === undefined || fresh ? undefined : kept.get(key(listed.revision))
    if (held) return held

    const served = await reads.schema(reader, origin)
    if (!served.ok) {
      const reason = /not found/i.test(served.message) ? 'not-installed' : served.reason
      const message =
        reason === 'not-installed' ? `${origin} is not installed on ${instance}.` : served.message
      return failed(target, reason, message, origin)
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

    // the Kernel's own callables are bound by no release, and no deployment serves its behavior
    // data
    const [behavior, released] =
      target.kind === 'kernel'
        ? [NO_BEHAVIOR_DATA, undefined]
        : await Promise.all([
            reads.behavior.read(reader, origin, revision),
            releaseOf(origin, served.value, listed),
          ])
    const release = released?.release
    const overlay = servedOverlay(behavior, { origin, ir: projected.ir })
    const value: StudioSchemaBundle = {
      domainId: domainIdOf(target),
      renderFingerprint: renderFingerprintOf({ root: projected.root, overlay, release }),
      schemaMode: 'canonical-admitted',
      schemaRevision: projected.revision,
      ir: withBehaviorClasses(projected.ir, { overlay, closure: projected.closure, release }),
      schemaRoot: projected.root,
      schemaClosure: projected.closure,
      overlay,
      error: null,
      extractedAt: new Date(reads.now()).toISOString(),
      installed: { instance, origin, revision },
      behaviorData: behavior.behaviorData ? 'read' : 'none',
      ...(release ? { release } : {}),
    }
    // a deployment that could not answer now is read again on the next read
    if (!released?.retry && !behavior.retry) remember(kept, key(revision), value, KEPT)
    return value
  }

  /**
   * What the instance recorded of an installed Domain's release, with the routes of the
   * `release.json` its pinned deployment serves; `retry` when that deployment could not answer now.
   */
  async function releaseOf(
    origin: string,
    served: InstalledSchemaDocument,
    listed: InstalledRevision | undefined,
  ): Promise<{ release: ReleaseFacts; retry: boolean }> {
    const pinned = listed?.release
    const read = pinned
      ? await reads.release({ url: pinned.url, releaseDigest: pinned.digest })
      : undefined
    const routes = read && 'release' in read ? read.release.routes : undefined
    return {
      release: releaseFactsOf(origin, { ...served.recorded, ...(routes ? { routes } : {}) }),
      retry: read !== undefined && 'failed' in read && read.failed === 'retry',
    }
  }

  /** A Live Domain's anatomy is its Schema's alone: no code is read for its Views' pages. */
  const anatomy = async (target: SourceTarget): Promise<DomainAnatomy | null> =>
    schemaOnlyAnatomy(originOf(target) ?? '')

  return {
    ref,
    bundle: (target, read = {}) => bundle(target, read.fresh === true),
    anatomy: (target) => anatomy(target),
  }
}

/** The instance's own reads, as the reader's lease makes them. */
export function instanceReads(versions: () => VersionsContext): LiveReads {
  return {
    installed: installedOn,
    schema: installedSchemaOf,
    release: (place) => readRelease(versions().deployment, place),
    versions,
    behavior: {
      read: async (reader, origin, revision) => {
        const through = extensionReads(versions().deployment)
        const answer = await installedBehaviorDataOf(reader, origin, revision, through)
        return answer.ok ? answer.value : { behaviorData: null, retry: true }
      },
    },
    now: Date.now,
  }
}
