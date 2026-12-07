import type { SchemaOverlay } from '../../../shared/contracts/schema'
/**
 * Any published version, opened read-only: the bundle its release serves (fetched and verified by
 * the CLI), decoded and admitted as that Publication's Schema, and projected into the same render
 * IR as a workspace Domain, marked as published so no editing surface treats it as a workspace
 * Domain. What its release binds, serves and asks is read from the `release.json` its deployment
 * serves (`release`). A Publication has no sources: its overlay is the behavior data its
 * deployment serves beside them (`sdk.astrale.ai/behavior`), with no source quoted, or none.
 *
 * A Publication names one release forever, so a projected version is kept by origin, version and
 * release digest; the decoding SDK is recorded with it. A projection is kept for the life of the
 * process only: this Studio's own projection code derives it, and no key on disk names that code.
 * The bundle it is projected from is the registry's, and the reader keeps it on disk.
 */
import type {
  PublicationSummary,
  PublishedSchemaBundle,
  Remote,
} from '../../../shared/contracts/versions'
import type { VersionsContext } from './context'
import type { RegistryReader } from './registry/reader'

import { publishedDomainId } from '../../../shared/contracts/versions'
import { behaviorOverlay } from '../../introspect/behavior/overlay'
import { publishedBehaviorData } from '../../introspect/behavior/read'
import { renderFingerprintOf } from '../../introspect/hash'
import { remember } from '../../reads/limits'
import { readRelease, releaseFactsOf } from '../../source/release'
import { decodingProject, projectSchema } from './decoding'

const KEPT = 8

export interface PublishedViewer {
  open(
    origin: string,
    version: string,
    options?: { fresh?: boolean },
  ): Promise<Remote<PublishedSchemaBundle>>
  /**
   * The render fingerprint of a Publication this Studio has opened since it started, read without
   * asking the registry; nothing for one it has not opened.
   */
  openedRender(origin: string, version: string): string | undefined
}

export function createPublishedViewer(
  context: VersionsContext,
  registry: RegistryReader,
): PublishedViewer {
  const kept = new Map<string, PublishedSchemaBundle>()
  /** Every Publication opened since start, by `origin@version`: its render fingerprint. */
  const opened = new Map<string, string>()
  /** The openings still running, so a reader who asks again joins one instead of a second. */
  const opening = new Map<string, Promise<Remote<PublishedSchemaBundle>>>()
  const readAt = () => new Date(context.now()).toISOString()

  return {
    openedRender: (origin, version) => opened.get(`${origin}@${version}`),
    async open(origin, version, options = {}) {
      const index = await registry.index(origin, { fresh: options.fresh === true })
      if (index.status !== 'ok') return index
      const publication = index.value.publications.find((entry) => entry.version === version)
      if (!publication) {
        return {
          status: 'not-found',
          message: `${origin} has no Publication ${version} this caller may read.`,
          readAt: index.readAt,
        }
      }
      const key = JSON.stringify([origin, version, publication.releaseDigest])
      const held = kept.get(key)
      // A yank is the one fact of a Publication that changes; the index read just now holds it.
      if (held) {
        const value = { ...held, publication: { ...held.publication, yanked: publication.yanked } }
        return { status: 'ok', value, readAt: held.extractedAt }
      }
      const running = opening.get(key)
      if (running) return running
      const answer = projectPublication(key, origin, version, publication)
      opening.set(key, answer)
      const settle = () => {
        if (opening.get(key) === answer) opening.delete(key)
      }
      void answer.then(settle, settle)
      return answer
    },
  }

  /** Decodes and projects one Publication the index lists, and keeps it once projected. */
  async function projectPublication(
    key: string,
    origin: string,
    version: string,
    publication: PublicationSummary,
  ): Promise<Remote<PublishedSchemaBundle>> {
    const project = await decodingProject(context, origin)
    if (project === null) {
      return {
        status: 'failed',
        message:
          'No installed @astrale-os/sdk can decode it: install the dependencies of a workspace Domain.',
        readAt: readAt(),
      }
    }
    const read = readRelease(context.deployment, publication)
    const behavior = publishedBehaviorData(context.deployment, publication, {
      origin,
      revision: publication.schemaRevision,
    })
    const bundle = await registry.bundleFile(origin, publication)
    if (bundle.status !== 'ok') return bundle

    const projected = await projectSchema(
      context,
      `publication:${origin}@${version}`,
      project,
      { bundleFile: bundle.value.file },
      origin,
      publication.schemaRevision,
    )
    if ('failed' in projected) {
      return {
        status: 'failed',
        message: `${origin} ${version} could not be opened: ${projected.failed}`,
        readAt: readAt(),
      }
    }

    const served = await read
    const release =
      'release' in served
        ? releaseFactsOf(origin, {
            bindings: served.release.bindings,
            capabilities: served.release.requirements.capabilities,
            routes: served.release.routes,
          })
        : undefined
    const { behaviorData, retry } = await behavior
    const overlay: SchemaOverlay | undefined = behaviorData
      ? { ...behaviorOverlay(behaviorData, { origin, ir: projected.ir }), sourceSpans: {} }
      : undefined
    const extractedAt = readAt()
    const value: PublishedSchemaBundle = {
      domainId: publishedDomainId(origin, version),
      renderFingerprint: renderFingerprintOf({ root: projected.root, overlay, release }),
      schemaMode: 'canonical-admitted',
      schemaRevision: projected.revision,
      ir: projected.ir,
      schemaRoot: projected.root,
      schemaClosure: projected.closure,
      overlay: overlay ?? { handlerLinks: [], definitions: [], integrations: [], sourceSpans: {} },
      behaviorData: overlay ? 'read' : 'none',
      error: null,
      extractedAt,
      ...(release ? { release } : {}),
      publication: {
        origin,
        version,
        schemaRevision: publication.schemaRevision,
        releaseDigest: publication.releaseDigest,
        bundleDigest: bundle.value.digest,
        publishedAt: publication.publishedAt,
        yanked: publication.yanked,
        decodedBy: {
          sdk: project.sdk,
          ...(project.domainId ? { domainId: project.domainId } : {}),
        },
      },
    }
    // a deployment that could not answer now is read again on the next opening
    if (!('failed' in served && served.failed === 'retry') && !retry)
      remember(kept, key, value, KEPT)
    opened.set(`${origin}@${version}`, value.renderFingerprint)
    return { status: 'ok', value, readAt: extractedAt }
  }
}
