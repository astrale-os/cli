import type { Call } from '@astrale-os/sdk/client'
import type { Node } from '@astrale-os/sdk/graph/node'
import type { QueryDocument } from '@astrale-os/sdk/query'

import { ResponseError } from '@astrale-os/sdk/client'
import { NodeId } from '@astrale-os/sdk/graph/node'
import { Path } from '@astrale-os/sdk/graph/path'
import { normalizeProperties } from '@astrale-os/sdk/graph/properties'
import {
  BUNDLE_MEDIA_TYPE,
  seal,
  url as releaseUrl,
  type DomainRelease,
  type HttpRoute,
  type RoleBinding,
  type ScopeBinding,
} from '@astrale-os/sdk/release'
import { createHash } from 'node:crypto'

import type { AdminRegistryContext } from '../client'

import { nodeListAnswer } from '../../__tests__/fixture'
import { AdminContract } from '../../contract'

/**
 * A fake Admin registry with the claim, read and change rules of Admin's one `Domain` registry
 * (CT26/CT27): a Domain is read by its admins and installers and by the members of a Fleet whose
 * catalog lists it (ObserveDomain), a Publication by the Domain's admins and installers only
 * (ReadPublication), `publish` and `yank`/`unyank` are domain_admin only, a version is written
 * once (same digest: created false; another digest: conflict). Admin keeps no bundle: the fake
 * deployments serve each release and its bundle, as a published deployment does.
 */
export interface FakePublication {
  readonly id: string
  readonly version: string
  readonly deploymentUrl: string
  readonly releaseDigest: string
  readonly buildDigest: string
  readonly schemaRevision: string
  readonly dependencies: readonly { readonly origin: string; readonly revision: string }[]
  readonly commit?: string
  readonly dirty?: true
  readonly createdAt: string
  yankedAt?: string
  /** A field a later Admin release adds; the CLI must ignore it. */
  readonly verifiedAt?: string
}

export interface FakeDomain {
  readonly id: string
  readonly origin: string
  /** Mutable: first claim gives a Domain without an administrator to its claimer. */
  readonly admins: Set<string>
  readonly installers: ReadonlySet<string>
  /** Members of a Fleet whose catalog lists the Domain: they read it, not its Publications. */
  readonly catalogReaders?: ReadonlySet<string>
  readonly publications: FakePublication[]
}

/** One immutable deployment: the `DomainRelease` v4 it serves and its Schema Bundle. */
export interface FakeRelease {
  readonly url: string
  readonly releaseDigest: `sha256:${string}`
  readonly buildDigest: `sha256:${string}`
  readonly document: DomainRelease
  readonly bytes: Uint8Array
}

export { BUNDLE_MEDIA_TYPE }
export const REVISION = `sha256:${'5'.repeat(64)}`

export function digestOf(bytes: Uint8Array): `sha256:${string}` {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
}

export function release(name: string): FakeRelease {
  const bytes = new TextEncoder().encode(JSON.stringify({ bundle: name }))
  const url = `https://${name}.svc.registry-proof.test`
  const buildDigest = digestOf(new TextEncoder().encode(`build:${name}`))
  const document = sealedRelease({
    origin: 'issues.astrale.ai',
    url,
    bundle: bytes,
    build: buildDigest,
  })
  return { url, releaseDigest: document.digest, buildDigest, document, bytes }
}

/**
 * The `DomainRelease` v4 of `origin` the deployment at `url` serves for the Schema
 * bundle `bundle` and the build `build`, binding each of `callables` to the deployment's invoke
 * endpoint and each of `views` (`<origin>:view.<name>`) at `/ui/<name>`, with `routes`, and asking
 * `scopes` and binding `roles`.
 */
export function sealedRelease(parts: {
  readonly origin: string
  readonly url: string
  readonly bundle?: Uint8Array
  readonly build?: `sha256:${string}`
  readonly callables?: readonly string[]
  readonly views?: readonly string[]
  readonly routes?: readonly HttpRoute[]
  readonly scopes?: readonly ScopeBinding[]
  readonly roles?: readonly RoleBinding[]
}): DomainRelease {
  const { origin } = parts
  const url = new URL(parts.url).origin
  const bytes = parts.bundle ?? new TextEncoder().encode(JSON.stringify({ bundle: url }))
  const bundle = digestOf(bytes)
  return seal({
    format: 'astrale.domain.release',
    version: 4,
    origin,
    identity: { issuer: url, subject: origin },
    build: { digest: parts.build ?? digestOf(new TextEncoder().encode(`build:${url}`)) },
    schema: {
      revision: REVISION,
      bundle: {
        href: `${url}/.well-known/astrale/bundle/${bundle.slice('sha256:'.length)}.json`,
        ref: { digest: bundle, mediaType: BUNDLE_MEDIA_TYPE, size: bytes.length },
      },
    },
    requirements: {
      capabilities: {
        ...(parts.roles ? { roles: parts.roles } : {}),
        ...(parts.scopes ? { scopes: parts.scopes } : {}),
      },
    },
    bindings: {
      callables: (parts.callables ?? []).map((callable) => ({
        callable,
        endpoint: { http: `${url}/.well-known/astrale/invoke` },
      })),
      views: (parts.views ?? []).map((view) => ({
        view,
        href: `${url}/ui/${view.slice(view.lastIndexOf('.') + 1)}`,
        handshake: 'shell',
      })),
    },
    routes: parts.routes ?? [],
  } as never)
}

export function publication(
  id: string,
  version: string,
  source: Pick<FakeRelease, 'url' | 'releaseDigest' | 'buildDigest'>,
  extra: Partial<FakePublication> = {},
): FakePublication {
  return {
    id,
    version,
    deploymentUrl: source.url,
    releaseDigest: source.releaseDigest,
    buildDigest: source.buildDigest,
    schemaRevision: REVISION,
    dependencies: [{ origin: 'shell.astrale.ai', revision: REVISION }],
    createdAt: '2026-10-04T10:00:00.000Z',
    ...extra,
  }
}

export interface FakeAdminOptions {
  readonly caller: string
  readonly domains: FakeDomain[]
  /** Deployments: what Admin finds when it publishes, and what `bundle` reads. */
  readonly releases?: readonly FakeRelease[]
  /** A refusal `publish` answers instead of reading the deployment. */
  readonly publishRefusal?: () => unknown
  /** Callers that are no Admin account: the Kernel refuses them a claim. */
  readonly strangers?: ReadonlySet<string>
  /** Astrale operators, who alone claim an origin in a namespace of Astrale. */
  readonly operators?: ReadonlySet<string>
  /** A refusal `Domain.create` answers instead of deciding the claim. */
  readonly claimRefusal?: () => unknown
  /** What Admin's Services answered the retention mark of a publish. */
  readonly retention?: 'marked' | 'failed' | 'not-applicable'
  /** Bundle bytes the deployments serve instead of the ones their release describes. */
  readonly servedBytes?: Uint8Array
  /** A release document the deployments serve instead of their own. */
  readonly servedRelease?: unknown
  /** An HTTP status every deployment GET answers instead of its document. */
  readonly deploymentStatus?: number
}

export function fakeAdmin(options: FakeAdminOptions) {
  const queries: QueryDocument[] = []
  const calls: Array<{ readonly target: string; readonly input: unknown }> = []
  const fetches: Array<{ readonly url: string; readonly redirect?: RequestRedirect }> = []
  /** The `accept` header of each deployment GET, in order. */
  const accepts: Array<string | null> = []
  let caller = options.caller
  let nextPublication = 1_000

  const versionsReadable = (domain: FakeDomain) =>
    domain.admins.has(caller) || domain.installers.has(caller)
  const readable = (domain: FakeDomain) =>
    versionsReadable(domain) || domain.catalogReaders?.has(caller) === true

  const query = async (document: QueryDocument) => {
    queries.push(document)
    const origins = propertyIn(document, AdminContract.properties.domain.origin)
    if (origins !== undefined) {
      return publicationsAnswer(
        options.domains.filter(
          (domain) => origins.includes(domain.origin) && versionsReadable(domain),
        ),
      )
    }
    const origin = propertyEqual(document, AdminContract.properties.domain.origin)
    const domains = options.domains.filter((domain) => domain.origin === origin && readable(domain))
    const expands = JSON.stringify(document).includes('publication_of_domain')
    const version = propertyEqual(document, AdminContract.properties.publication.version)
    const nodes: Node[] = expands
      ? domains
          .filter(versionsReadable)
          .flatMap((domain) =>
            domain.publications
              .filter((entry) => version === undefined || entry.version === version)
              .map(publicationNode),
          )
      : domains.map(domainNode)
    return nodeListAnswer(nodes)
  }

  /** First claim (`Domain.create`), as Admin decides it. */
  const claim = (origin: string) => {
    if (options.strangers?.has(caller) === true) throw refusal(2004, 'ACCESS_DENIED')
    if (options.claimRefusal !== undefined) throw options.claimRefusal()
    if (
      RESERVED.some((name) => origin === name || origin.endsWith(`.${name}`)) &&
      options.operators?.has(caller) !== true
    )
      throw declared(4001, 'DOMAIN_ORIGIN_RESERVED', { origin })
    let domain = options.domains.find((entry) => entry.origin === origin)
    if (domain === undefined) {
      domain = {
        id: `claimed-${options.domains.length + 1}`,
        origin,
        admins: new Set([caller]),
        installers: new Set(),
        publications: [],
      }
      options.domains.push(domain)
    } else if (domain.admins.size === 0) domain.admins.add(caller)
    else if (!domain.admins.has(caller))
      throw declared(4001, 'DOMAIN_CONFLICT', { reason: 'registered-to-another-administrator' })
    return { id: `@${domain.id}`, origin, name: origin }
  }

  const call = async (request: Call) => {
    const target = String(request.target)
    calls.push({ target, input: request.input })
    if (target === CLAIM) return claim((request.input as { readonly origin: string }).origin)
    const [receiver, method] = target.split('::')
    const id = receiver!.slice(1)
    if (method === String(methodKey('Domain', 'publish'))) {
      const domain = options.domains.find((entry) => entry.id === id)
      if (domain === undefined) throw refusal(3002, 'NOT_FOUND')
      // A caller who cannot read the receiver is refused 2004, as the Kernel answers (#446).
      if (!readable(domain) || !domain.admins.has(caller)) throw refusal(2004, 'ACCESS_DENIED')
      const input = request.input as {
        version: string
        deploymentUrl: string
        releaseDigest: string
        commit?: string
        dirty?: boolean
      }
      const existing = domain.publications.find((entry) => entry.version === input.version)
      if (existing !== undefined) {
        if (existing.releaseDigest === input.releaseDigest)
          return { publication: summaryOf(existing), created: false, retention }
        throw declared(4001, 'PUBLICATION_VERSION_CONFLICT', { existing: summaryOf(existing) })
      }
      if (options.publishRefusal !== undefined) throw options.publishRefusal()
      const served = options.releases?.find((entry) => entry.url === input.deploymentUrl)
      if (served === undefined)
        throw declared(1003, 'RELEASE_INVALID', { reason: 'release-absent' })
      if (served.releaseDigest !== input.releaseDigest)
        throw declared(4001, 'RELEASE_DIGEST_MISMATCH', {
          expected: input.releaseDigest,
          served: served.releaseDigest,
        })
      const created = publication(String((nextPublication += 1)), input.version, served, {
        ...(input.commit === undefined ? {} : { commit: input.commit.toLowerCase() }),
        ...(input.dirty === true ? { dirty: true as const } : {}),
      })
      domain.publications.push(created)
      return { publication: summaryOf(created), created: true, retention }
    }
    for (const name of ['yank', 'unyank'] as const) {
      if (method !== String(methodKey('Publication', name))) continue
      const domain = options.domains.find((entry) =>
        entry.publications.some((candidate) => candidate.id === id),
      )
      const entry = domain?.publications.find((candidate) => candidate.id === id)
      if (domain === undefined || entry === undefined) throw refusal(3002, 'NOT_FOUND')
      // A caller who cannot read the receiver is refused 2004, as the Kernel answers (#446).
      if (!versionsReadable(domain) || !domain.admins.has(caller))
        throw refusal(2004, 'ACCESS_DENIED')
      if (name === 'yank') entry.yankedAt ??= '2026-10-04T12:00:00.000Z'
      else delete entry.yankedAt
      return summaryOf(entry)
    }
    throw refusal(3001, 'METHOD_NOT_FOUND')
  }

  const retention = options.retention ?? 'marked'

  /** The deployments, as a published one serves them: anyone may read them, in place. */
  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    fetches.push({ url, ...(init.redirect === undefined ? {} : { redirect: init.redirect }) })
    accepts.push(new Headers(init.headers).get('accept'))
    if (options.deploymentStatus !== undefined)
      return new Response('unavailable', { status: options.deploymentStatus })
    for (const served of options.releases ?? []) {
      if (url === releaseUrl(served.url))
        return Response.json(options.servedRelease ?? served.document)
      if (url === served.document.schema.bundle.href) {
        const bytes = options.servedBytes ?? served.bytes
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(bytes.subarray(0, Math.floor(bytes.length / 2)))
              controller.enqueue(bytes.subarray(Math.floor(bytes.length / 2)))
              controller.close()
            },
          }),
          { headers: { 'content-type': BUNDLE_MEDIA_TYPE } },
        )
      }
    }
    return new Response('not found', { status: 404 })
  }

  const context = {
    session: { call },
    graph: { query },
    deployment: { fetch, timeoutMs: 5_000 },
  } as unknown as AdminRegistryContext

  return {
    context,
    queries,
    calls,
    fetches,
    accepts,
    as(principal: string) {
      caller = principal
    },
  }
}

/** The namespaces Admin reserves, written out: the CLI's own list is what the tests check. */
const RESERVED = ['astrale.ai', 'astrale.app', 'astrale.cloud', 'astrale.net']

/** The static `Domain.create` target, as the CLI's Admin contract addresses it. */
const CLAIM = String(Path.staticMethod(Path.project(AdminContract.classes.Domain), 'create'))

function methodKey(className: 'Domain' | 'Publication', name: string): string {
  return `admin.astrale.ai:class.${className}.method.${name}`
}

function domainNode(domain: FakeDomain): Node {
  return {
    id: NodeId(domain.id),
    class: 'admin.astrale.ai:Domain' as Node['class'],
    props: normalizeProperties({
      [AdminContract.properties.domain.origin]: domain.origin,
    }),
  }
}

function publicationNode(entry: FakePublication): Node {
  const keys = AdminContract.properties.publication
  return {
    id: NodeId(entry.id),
    class: 'admin.astrale.ai:Publication' as Node['class'],
    props: normalizeProperties({
      [keys.version]: entry.version,
      [keys.deploymentUrl]: entry.deploymentUrl,
      [keys.releaseDigest]: entry.releaseDigest,
      [keys.buildDigest]: entry.buildDigest,
      [keys.schemaRevision]: entry.schemaRevision,
      [keys.dependencies]: entry.dependencies.map((dependency) => ({ ...dependency })),
      ...(entry.commit === undefined ? {} : { [keys.commit]: entry.commit }),
      ...(entry.dirty === undefined ? {} : { [keys.dirty]: entry.dirty }),
      ...(entry.yankedAt === undefined ? {} : { [keys.yankedAt]: entry.yankedAt }),
      [keys.createdAt]: entry.createdAt,
      'kernel.astrale.ai:class.Timestamped.property.updatedAt': entry.createdAt,
    }),
  }
}

/** The `PublicationSummary` Admin's Methods answer (CT27). */
export function summaryOf(entry: FakePublication): Record<string, unknown> {
  return {
    id: `@${entry.id}`,
    version: entry.version,
    deploymentUrl: entry.deploymentUrl,
    releaseDigest: entry.releaseDigest,
    buildDigest: entry.buildDigest,
    schemaRevision: entry.schemaRevision,
    dependencies: entry.dependencies.map((dependency) => ({ ...dependency })),
    ...(entry.commit === undefined ? {} : { commit: entry.commit }),
    ...(entry.dirty === undefined ? {} : { dirty: entry.dirty }),
    createdAt: entry.createdAt,
    ...(entry.yankedAt === undefined ? {} : { yankedAt: entry.yankedAt }),
    ...(entry.verifiedAt === undefined ? {} : { verifiedAt: entry.verifiedAt }),
  }
}

export function refusal(code: number, name: string): ResponseError {
  return new ResponseError(code as never, name, 'inv-test' as never)
}

export function declared(
  code: number,
  name: string,
  details: Record<string, unknown>,
  message = name,
): ResponseError {
  return new ResponseError(
    code as never,
    message,
    'inv-test' as never,
    { code: name, details } as never,
  )
}

/** The value a condition of the document wants `property` to equal, wherever it stands. */
/** The Publications of `domains`, each with its Domain in the `domain` Branch. */
function publicationsAnswer(domains: readonly FakeDomain[]) {
  const answers = domains.flatMap((domain) =>
    domain.publications.map((entry) => ({
      domain: domainNode(domain),
      node: publicationNode(entry),
    })),
  )
  const answer = nodeListAnswer(answers.map(({ node }) => node))
  return {
    ...answer,
    facts: [...answer.facts, ...nodeListAnswer(domains.map(domainNode)).facts],
    list: {
      ...answer.list,
      items: answers.map(({ domain, node }) => ({
        fact: node.id,
        class: node.class,
        branches: { domain: nodeListAnswer([domain]).list },
      })),
    },
  }
}

/** The values the first `in` on `property` takes, wherever the document writes it. */
function propertyIn(condition: unknown, property: string): readonly unknown[] | undefined {
  if (condition === null || typeof condition !== 'object') return undefined
  const atom = condition as { op?: unknown; property?: unknown; values?: readonly unknown[] }
  if (atom.op === 'in' && atom.property === property) return atom.values
  for (const part of Object.values(condition)) {
    const found = propertyIn(part, property)
    if (found !== undefined) return found
  }
  return undefined
}

function propertyEqual(condition: unknown, property: string): string | undefined {
  if (condition === null || typeof condition !== 'object') return undefined
  const atom = condition as { op?: unknown; property?: unknown; value?: unknown }
  if (atom.op === 'eq' && atom.property === property) return String(atom.value)
  for (const part of Object.values(condition)) {
    const found = propertyEqual(part, property)
    if (found !== undefined) return found
  }
  return undefined
}
