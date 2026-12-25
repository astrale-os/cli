import type { ClientSession } from '@astrale-os/sdk/client/session'
import type { Node } from '@astrale-os/sdk/graph/node'
import type { FileHandle } from 'node:fs/promises'

import { ClassKey } from '@astrale-os/sdk/graph/class'
import { Path } from '@astrale-os/sdk/graph/path'
import { MethodKey } from '@astrale-os/sdk/schema'
import { randomUUID } from 'node:crypto'
import { open, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

import type { ObservedPublication } from './decode'
import type { DeploymentReader } from './deployment'
import type {
  ClaimResultV1,
  PublicationBundleV1,
  PublicationSummaryV1,
  PublishRequestV1,
  PublishResultV1,
  RegistryBundleV1,
  RegistryIndexV1,
  YankResultV1,
} from './model'

import { AstraleError, InternalError } from '../../errors'
import { AdminContract, callAdminMethod, callAdminStaticMethod } from '../contract'
import {
  readAllNodes,
  readNodePage,
  type AdminGraphQueryApi,
  type NodeListDocument,
  type NodePage,
} from '../graph'
import { observedPublication, publicationFromAdmin, publishedFromAdmin } from './decode'
import { publishedRelease, readPublishedBundle } from './deployment'
import { registryFailure } from './failure'
import { RegistryError } from './model'
import { byPrecedenceDescending } from './order'

/** Bound of one Domain's index: far above any release cadence, small enough for one command. */
const MAXIMUM_PUBLICATIONS = 10_000
const PUBLICATIONS_PER_PAGE = 256
const MAXIMUM_PAGES = Math.ceil(MAXIMUM_PUBLICATIONS / PUBLICATIONS_PER_PAGE) + 1
/** Origins read by one Query: the most values one `in` takes. */
const ORIGINS_PER_READ = 16
/** The bound of each deployment GET when the caller names none (the CLI's default `--timeout`). */
const DEPLOYMENT_TIMEOUT_MS = 30_000

export interface AdminRegistryContext {
  readonly session: Pick<ClientSession, 'call'>
  readonly graph: AdminGraphQueryApi
  /** How `bundle` reads the published deployment: the global `fetch`, 30 s per GET, by default. */
  readonly deployment?: Partial<DeploymentReader>
}

export interface AdminRegistryApi {
  /** Every Publication of one origin the caller may read, highest precedence first. */
  index(origin: string): Promise<RegistryIndexV1>
  /**
   * The Publications of several origins the caller may read, highest precedence first. An origin not
   * registered, not readable or without a readable version has none: the answer does not tell them
   * apart.
   */
  publications(
    origins: readonly string[],
  ): Promise<ReadonlyMap<string, readonly PublicationSummaryV1[]>>
  /** Download one Publication's bundle from its deployment to `output`, digest and size verified. */
  bundle(origin: string, version: string, output: string): Promise<RegistryBundleV1>
  /** One page of the Domains the caller may read, as Admin's graph answers it. */
  domains(page: { readonly size: number; readonly after?: string }): Promise<NodePage>
  /**
   * Claim one origin (`Domain.create`): an origin no one has goes to its caller, who becomes the
   * first administrator of its Domain. Idempotent for a caller who administers the Domain.
   */
  claim(origin: string): Promise<ClaimResultV1>
  /** Ask Admin to name the release with the version (`Domain.publish`). */
  publish(request: PublishRequestV1): Promise<PublishResultV1>
  /** Take one version out of resolution, or put it back with `undo`. */
  yank(
    origin: string,
    version: string,
    options?: { readonly undo?: boolean },
  ): Promise<YankResultV1>
}

/**
 * The Domain version registry as the CLI reads and writes it. Reads are the caller's own Queries
 * on Admin's graph, so `ObserveDomain` and `ReadPublication` decide what the caller sees
 * (Résolution [.78020] [.79495]); changes are Admin Methods whose Policies decide who may make
 * them. An origin is claimed before its first version: the Domain then exists for its claimer. No read lists who holds access (AM-53): a Domain the caller cannot read is reported
 * exactly like an absent one. A bundle is read from the deployment its Publication names, never
 * from Admin, which keeps no copy.
 */
export function connectAdminRegistry(context: AdminRegistryContext): AdminRegistryApi {
  const Domain = AdminContract.classes.Domain
  const Publication = AdminContract.classes.Publication
  const deployment: DeploymentReader = Object.freeze({
    fetch: context.deployment?.fetch ?? ((input, init) => globalThis.fetch(input, init)),
    timeoutMs: context.deployment?.timeoutMs ?? DEPLOYMENT_TIMEOUT_MS,
  })

  const domainOf = async (origin: string): Promise<string> => {
    const nodes = await readAllNodes(context.graph, domainList(originEquals(origin)), {
      label: 'Admin Domain',
      maximum: 2,
      maximumPages: 2,
    })
    if (nodes.length === 0) throw domainNotFound(origin)
    if (nodes.length > 1) throw responseInvalid('Admin answered several Domains of one origin.')
    return String(nodes[0]!.id)
  }

  const publicationsOf = (origin: string, version?: string): Promise<readonly Node[]> => {
    const ofDomain = {
      op: 'exists',
      via: [ClassKey.of(AdminContract.edges.publicationOfDomain)],
      direction: 'outgoing',
      node: originEquals(origin),
    } as const
    return readAllNodes(
      context.graph,
      {
        query: 'astrale.query/7',
        list: {
          nodes: [ClassKey.of(Publication)],
          where:
            version === undefined
              ? ofDomain
              : {
                  op: 'and',
                  operands: [
                    ofDomain,
                    {
                      op: 'eq',
                      property: AdminContract.properties.publication.version,
                      value: version,
                    },
                  ],
                },
          select: 'value',
        },
      },
      version === undefined
        ? {
            label: 'Admin Publications',
            maximum: MAXIMUM_PUBLICATIONS,
            maximumPages: MAXIMUM_PAGES,
          }
        : { label: 'Admin Publication', maximum: 2, maximumPages: 2 },
    )
  }

  /** One version's Publication; an empty answer is told apart from an unreadable Domain. */
  const publicationOf = async (origin: string, version: string): Promise<ObservedPublication> => {
    const nodes = await publicationsOf(origin, version)
    if (nodes.length > 1)
      throw responseInvalid(`Admin answered several Publications of ${version}.`)
    if (nodes.length === 0) {
      await domainOf(origin)
      throw new RegistryError(
        'PUBLICATION_NOT_FOUND',
        `${origin} has no published version ${version} readable by this caller.`,
        { origin, version },
      )
    }
    const observed = observedPublication(nodes[0]!)
    if (observed.summary.version !== version)
      throw responseInvalid('Admin answered another version than the one asked.')
    return observed
  }

  return Object.freeze({
    domains: (page: { readonly size: number; readonly after?: string }) =>
      readNodePage(context.graph, domainList(), page, 'Admin Domains'),
    async index(origin: string): Promise<RegistryIndexV1> {
      try {
        const nodes = await publicationsOf(origin)
        // One Query answers the index; only an empty one is checked against the Domain itself.
        if (nodes.length === 0) await domainOf(origin)
        const publications = nodes.map((node) => observedPublication(node).summary)
        if (new Set(publications.map((entry) => entry.version)).size !== publications.length)
          throw responseInvalid('Admin answered one version twice.')
        return Object.freeze({
          format: 'astrale.registry-index',
          version: 1,
          origin,
          publications: Object.freeze([...publications].sort(byPrecedenceDescending)),
        })
      } catch (error) {
        throw registryFailure(error, 'read')
      }
    },

    async publications(origins: readonly string[]) {
      try {
        const parts = Array.from(
          { length: Math.ceil(origins.length / ORIGINS_PER_READ) },
          (_, part) => origins.slice(part * ORIGINS_PER_READ, (part + 1) * ORIGINS_PER_READ),
        )
        const read = await Promise.all(
          parts.map((part) => publicationsByOrigin(context.graph, part)),
        )
        return new Map(read.flatMap((part) => [...part]))
      } catch (error) {
        throw registryFailure(error, 'read')
      }
    },

    async bundle(origin: string, version: string, output: string): Promise<RegistryBundleV1> {
      let publication: ObservedPublication
      try {
        publication = await publicationOf(origin, version)
      } catch (error) {
        throw registryFailure(error, 'read')
      }
      const target = resolve(output)
      const partial = join(dirname(target), `.${basename(target)}.${randomUUID()}.partial`)
      // The output is checked and its partial file created before the deployment is read, so an
      // unwritable --output costs no transfer and is reported as the caller's error.
      const file = await openOutput(target, partial)
      let closed = false
      let bundle: PublicationBundleV1
      try {
        // The release is admitted only with the Publication's release digest, so its descriptor
        // is the one Admin verified when it published the version.
        const release = await publishedRelease(deployment, publication.summary)
        bundle = await readPublishedBundle(deployment, release, async (chunk) => {
          await written(target, writeFully(file, chunk))
        })
        await written(target, file.sync())
        closed = true
        await written(target, file.close())
        await written(target, rename(partial, target))
      } catch (error) {
        if (!closed) await file.close().catch(() => undefined)
        await rm(partial, { force: true })
        throw registryFailure(error, 'read')
      }
      return Object.freeze({
        format: 'astrale.registry-bundle',
        version: 1,
        publication: Object.freeze({ origin, version }),
        bundle,
      })
    },

    async claim(origin: string): Promise<ClaimResultV1> {
      try {
        const claimed = await callAdminStaticMethod(context.session, Domain, 'create', { origin })
        if ((claimed as { readonly origin?: unknown } | null)?.origin !== origin)
          throw responseInvalid('Admin answered a Domain the claim does not name.')
        return Object.freeze({ format: 'astrale.registry-claim-result', version: 1, origin })
      } catch (error) {
        throw registryFailure(error, 'claim')
      }
    },

    async publish(request: PublishRequestV1): Promise<PublishResultV1> {
      const { publication } = request
      // Only the call that follows this read can change something.
      const domain = await reading(() => domainOf(publication.origin))
      try {
        const published = publishedFromAdmin(
          await callAdminMethod(
            context.session,
            Path.parse(`@${domain}`),
            MethodKey.of(Domain, 'publish'),
            {
              version: publication.version,
              deploymentUrl: publication.url,
              releaseDigest: publication.releaseDigest,
              ...(publication.commit === undefined ? {} : { commit: publication.commit }),
              ...(publication.dirty ? { dirty: true } : {}),
            },
          ),
        )
        const summary = published.publication.summary
        if (
          summary.version !== publication.version ||
          summary.releaseDigest !== publication.releaseDigest
        ) {
          throw responseInvalid('Admin answered a Publication the request does not name.')
        }
        return Object.freeze({
          format: 'astrale.registry-publish-result',
          version: 1,
          status: published.created ? 'created' : 'unchanged',
          publication: summary,
          retention: published.retention,
        })
      } catch (error) {
        throw registryFailure(error, 'change')
      }
    },

    async yank(
      origin: string,
      version: string,
      options: { readonly undo?: boolean } = {},
    ): Promise<YankResultV1> {
      const undo = options.undo === true
      const before = await reading(() => publicationOf(origin, version))
      try {
        const after = publicationFromAdmin(
          await callAdminMethod(
            context.session,
            Path.parse(`@${before.node}`),
            MethodKey.of(Publication, undo ? 'unyank' : 'yank'),
            {},
          ),
        )
        if (
          after.node !== before.node ||
          after.summary.version !== version ||
          after.summary.yanked === undo
        ) {
          throw responseInvalid('Admin answered a Publication state the request does not name.')
        }
        return Object.freeze({
          format: 'astrale.registry-yank-result',
          version: 1,
          status: before.summary.yanked === after.summary.yanked ? 'unchanged' : 'changed',
          publication: after.summary,
        })
      } catch (error) {
        throw registryFailure(error, 'change')
      }
    },
  })
}

/**
 * The Publications of up to `ORIGINS_PER_READ` origins, page after page of one Query. Each names its
 * Domain in a Branch: both ends come from one answer, so a Publication never lands on another origin.
 */
async function publicationsByOrigin(
  graph: AdminGraphQueryApi,
  origins: readonly string[],
): Promise<ReadonlyMap<string, readonly PublicationSummaryV1[]>> {
  const property = AdminContract.properties.domain.origin
  const ofDomain = {
    via: [ClassKey.of(AdminContract.edges.publicationOfDomain)],
    direction: 'outgoing',
    node: { op: 'in', property, values: origins },
  } as const
  const found = new Map<string, PublicationSummaryV1[]>(origins.map((origin) => [origin, []]))
  let read = 0
  let after: string | undefined
  do {
    const { facts, list } = await graph.query(
      {
        query: 'astrale.query/7',
        list: {
          nodes: [ClassKey.of(AdminContract.classes.Publication)],
          where: { op: 'exists', ...ofDomain },
          select: 'value',
          with: [{ name: 'domain', ...ofDomain, mode: 'optional', select: 'value' }],
        },
      },
      {
        paging: {
          sizes: [
            { at: [], size: PUBLICATIONS_PER_PAGE },
            { at: ['domain'], size: 1 },
          ],
          ...(after === undefined ? {} : { after }),
        },
      },
    )
    const values = new Map(facts.map((entry) => [entry.fact, entry.values]))
    for (const item of list.items) {
      const props = values.get(item.fact)
      const domain = item.branches.domain
      const of = domain !== undefined && 'items' in domain ? domain.items[0]?.fact : undefined
      const origin = of === undefined ? undefined : values.get(of)?.[property]
      const publications = typeof origin === 'string' ? found.get(origin) : undefined
      if (typeof item.fact !== 'string' || item.class === undefined || props === undefined)
        throw responseInvalid('Admin omitted the values of a Publication.')
      if (publications === undefined)
        throw responseInvalid('Admin answered a Publication without its Domain.')
      const { summary } = observedPublication({ id: item.fact, class: item.class, props })
      if (publications.some((entry) => entry.version === summary.version))
        throw responseInvalid('Admin answered one version twice.')
      publications.push(summary)
    }
    read += list.items.length
    if (read > MAXIMUM_PUBLICATIONS) throw responseInvalid('Admin answered too many Publications.')
    const next = list.complete ? undefined : list.cursor
    if (next !== undefined && next === after) throw responseInvalid('Admin repeated a cursor.')
    after = next
  } while (after !== undefined)
  for (const publications of found.values()) publications.sort(byPrecedenceDescending)
  return found
}

function originEquals(origin: string) {
  return { op: 'eq', property: AdminContract.properties.domain.origin, value: origin } as const
}

/** The Domains the caller may read, or the one `where` keeps. */
function domainList(where?: ReturnType<typeof originEquals>): NodeListDocument {
  return {
    query: 'astrale.query/7',
    list: {
      nodes: [ClassKey.of(AdminContract.classes.Domain)],
      ...(where === undefined ? {} : { where }),
      select: 'value',
    },
  }
}

/** One read a change starts from: its failure left everything as it was. */
async function reading<Value>(read: () => Promise<Value>): Promise<Value> {
  try {
    return await read()
  } catch (error) {
    throw registryFailure(error, 'read')
  }
}

function domainNotFound(origin: string): RegistryError {
  return new RegistryError(
    'REGISTRY_DOMAIN_NOT_FOUND',
    `No Domain ${origin} is readable by this caller: it is absent, or the caller holds neither domain_installer nor domain_admin on it.`,
    { origin },
  )
}

function responseInvalid(message: string): RegistryError {
  return new RegistryError('REGISTRY_UNAVAILABLE', message, { reason: 'response-invalid' })
}

/** Refuse an output that is a directory, then create the partial file next to it. */
async function openOutput(target: string, partial: string): Promise<FileHandle> {
  let existing
  try {
    existing = await stat(target)
  } catch (error) {
    if (fileErrorCode(error) !== 'ENOENT') throw outputFailure(target, error)
  }
  if (existing?.isDirectory() === true) throw outputFailure(target, undefined, 'EISDIR')
  return written(target, open(partial, 'wx', 0o644))
}

/**
 * Write the whole chunk at the file's position: `write` may take fewer bytes than it is given, and
 * the digest checked afterwards covers what was downloaded, not what reached the file.
 */
async function writeFully(file: FileHandle, chunk: Uint8Array): Promise<void> {
  let offset = 0
  while (offset < chunk.byteLength) {
    const { bytesWritten } = await file.write(chunk, offset, chunk.byteLength - offset)
    if (bytesWritten <= 0) throw new InternalError('The output file took no bytes.')
    offset += bytesWritten
  }
}

/** One local file operation of the download: its failure is the caller's, not Admin's. */
async function written<Value>(target: string, operation: Promise<Value>): Promise<Value> {
  try {
    return await operation
  } catch (error) {
    throw outputFailure(target, error)
  }
}

function outputFailure(target: string, cause: unknown, code = fileErrorCode(cause)): AstraleError {
  return new AstraleError(
    'FILE_WRITE_FAILED',
    `Cannot write --output ${target}${code === undefined ? '' : ` (${code})`}.`,
    'Name a file in an existing, writable directory; nothing took the output name.',
    cause === undefined ? undefined : { cause },
  )
}

function fileErrorCode(error: unknown): string | undefined {
  const code = (error as { readonly code?: unknown } | null)?.code
  return typeof code === 'string' ? code : undefined
}
