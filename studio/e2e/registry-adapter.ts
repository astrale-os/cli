import { type DomainRelease, encode, type HttpRoute, MEDIA_TYPE } from '@astrale-os/sdk/release'
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * The registry the E2E server reads (see `server.ts`): the Studio's own, in this process, except
 * for the origins `registry.ts` serves. Those are answered by an Admin registry of this file's,
 * read through the adapter the Studio reads Admin with (`createCliSessionRegistry`), so a served
 * answer is decoded, refused and taken as a bundle receipt exactly as Admin's is. A served refusal
 * keeps its code, message and details, as the CLI's composition keeps a registry's. A served bundle
 * holds the fixture's Payments Classes at one stage, under the origin served, encoded by the
 * fixture's own SDK. Each served Publication names a deployment of its own, whose release, when the
 * spec gives one, is sealed by the SDK the Studio reads it with and served by `fetchDeployment`.
 * Every other read reaches the CLI's own session, which this run's fresh home has signed in to
 * nothing. Nothing reaches the network.
 */
import type { HostAdminSession, HostRefusal } from '../host'
import type { RegistryPort } from '../server/workspace/versions/registry/port'

import { studioHost } from '../server/host'
import { sealedRelease } from '../server/test-release'
import { createCliSessionRegistry } from '../server/workspace/versions/registry/cli-session'
import {
  PAYMENTS,
  REGISTRY_DIR,
  registryFile,
  type RegistryAnswer,
  type SchemaStage,
  type ServedPublication,
} from './registry'

const FIXTURE = join(import.meta.dir, 'fixture')

const sha256 = (bytes: Uint8Array | string) =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`

async function servedAnswer(origin: string): Promise<RegistryAnswer | undefined> {
  const text = await readFile(registryFile(origin), 'utf8').catch(() => undefined)
  return text === undefined ? undefined : (JSON.parse(text) as RegistryAnswer)
}

/** A refusal the served registry answers with, as the CLI would compose it for its caller. */
class ServedRefusal extends Error {
  constructor(readonly refusal: HostRefusal) {
    super(refusal.message)
  }
}

/**
 * Admin's answer to a read of an origin served without an index: its refusal, or a document that is
 * neither what was asked nor a refusal.
 */
function otherwise(answer: Exclude<RegistryAnswer, { answer: 'index' }> | undefined): unknown {
  // a spec names any code the CLI may compose, its connection's included
  if (answer?.answer === 'refusal')
    throw new ServedRefusal({
      code: answer.code,
      message: answer.message,
      ...(answer.details === undefined ? {} : { details: answer.details }),
    })
  return { neither: 'index nor error' }
}

// ─── The Payments Classes at each stage ────────────────────────────────────────

interface Encoded {
  bytes: Uint8Array
  revision: string
  dependencies: Array<{ origin: string; revision: string }>
}

/**
 * The Schema `origin` publishes at `stage`. Payments as built is the fixture's own Schema, so its
 * revision is the one Crm is built against; every other is assembled here from Classes of its
 * own, since a Class value belongs to the one Schema that first declares it.
 */
async function encoded(origin: string, stage: SchemaStage): Promise<Encoded> {
  // the fixture's SDK, the one instance its authored Schema is built with
  const sdk = await import(Bun.resolveSync('@astrale-os/sdk/schema', FIXTURE))
  const { PaymentsSchema, payoutMethods } = await import(join(FIXTURE, 'schema', 'external.ts'))
  const { boolean, string } = await import(join(FIXTURE, 'schema', 'values.ts'))
  const { icons } = await import(join(FIXTURE, 'schema', 'icons.ts'))
  const declared = (description: string, property: string, methods = {}) =>
    sdk.nodeClass({
      policies: { read: true },
      description,
      icon: icons.payment,
      properties: { [property]: string },
      methods,
    })
  const nothing = sdk.valueSchema()({ type: 'object', properties: {} })
  const callable = (description: string) => ({
    description,
    auth: 'authenticated',
    input: nothing,
    output: boolean,
  })
  const declarations = () => {
    const PaymentProcessor = declared(
      'An external provider that processes customer payments.',
      'name',
    )
    if (stage === 'before-payouts') return { classes: { PaymentProcessor } }
    const Payout = declared(
      'A transfer of settled funds to the merchant.',
      'reference',
      payoutMethods(),
    )
    if (stage === 'as-built') return { classes: { PaymentProcessor, Payout } }
    const Refund = sdk.nodeClass({
      policies: { read: true },
      description: 'Money returned to a customer for a settled payment.',
      icon: icons.payment,
      properties: { reference: string },
      methods: {
        issue: sdk.method(callable('Send the refund to the customer.')),
        cancel: sdk.method(callable('Withdraw the refund before it is sent.')),
      },
    })
    return {
      classes: { PaymentProcessor, Payout, Refund },
      functions: { refundsDue: sdk.func(callable('The refunds due today.')) },
      views: {
        refunds: sdk.view({ description: 'The refunds of the day.' }),
        disputes: sdk.view({ description: 'The payments customers dispute.' }),
      },
    }
  }
  const authored =
    origin === PAYMENTS && stage === 'as-built'
      ? PaymentsSchema
      : sdk.defineSchema(origin, { name: 'Test Domain', ...declarations() })
  const bundle = sdk.bundle.accept(sdk.bundle.create(authored))
  return {
    bytes: sdk.bundle.encode(bundle),
    revision: sdk.schema.revision(bundle.root),
    dependencies: bundle.closure.map((root: { origin: string }) => ({
      origin: root.origin,
      revision: sdk.schema.revision(root),
    })),
  }
}

// ─── The deployments the served Publications name ──────────────────────────────

/** The deployment a served Publication names: a host of its own, as each deployment has. */
const deploymentOf = (origin: string, version: string) =>
  `https://${sha256(`${origin}@${version}`).slice(7, 23)}.deployments.e2e.invalid`

/** The release a served Publication's deployment serves, sealed; none without one. */
function releaseOf(origin: string, publication: ServedPublication): DomainRelease | undefined {
  const served = publication.release
  if (!served) return undefined
  const deployment = deploymentOf(origin, publication.version)
  const key = (local: string) => `${origin}:${local}`
  return sealedRelease({
    origin: origin,
    url: deployment,
    callables: served.callables?.map(key),
    views: served.views?.map(key),
    routes: served.routes?.map(({ path, callable, ...route }) => ({
      ...route,
      // a key the seal admits or refuses
      callable: key(callable) as HttpRoute['callable'],
      href: `${deployment}${path}`,
    })),
    scopes: served.scopes,
  })
}

/**
 * What the deployments of the served Publications answer (see `context.ts`): its release, for one
 * a spec gives a release; a 404 for every other read, as a deployment serving no release answers.
 * No other host is reached.
 */
export async function fetchDeployment(input: RequestInfo | URL): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input)
  const files = await readdir(REGISTRY_DIR).catch(() => [] as string[])
  for (const origin of files.map((file) => file.replace(/\.json$/, ''))) {
    const answer = await servedAnswer(origin)
    if (answer?.answer !== 'index') continue
    const publication = answer.publications.find(
      (entry) => new URL(deploymentOf(origin, entry.version)).host === url.host,
    )
    if (!publication) continue
    const release = releaseOf(origin, publication)
    if (!release || url.pathname !== '/.well-known/astrale/release.json') break
    return new Response(new TextDecoder().decode(encode(release)), {
      headers: { 'content-type': MEDIA_TYPE },
    })
  }
  return new Response(null, { status: 404 })
}

// ─── The served registry ───────────────────────────────────────────────────────

const served: Pick<HostAdminSession, 'index' | 'bundle'> = {
  async index(origin) {
    const answer = await servedAnswer(origin)
    if (answer?.answer !== 'index') return otherwise(answer)
    const publications = []
    for (const publication of answer.publications) {
      const schema = await encoded(origin, publication.stage)
      publications.push({
        version: publication.version,
        url: deploymentOf(origin, publication.version),
        releaseDigest:
          releaseOf(origin, publication)?.digest ??
          sha256(`release ${origin}@${publication.version} ${schema.revision}`),
        buildDigest: sha256(`build ${origin}@${publication.version}`),
        schemaRevision: schema.revision,
        dependencies: schema.dependencies,
        dirty: false,
        yanked: publication.yanked === true,
        publishedAt: publication.publishedAt,
      })
    }
    return { format: 'astrale.registry-index', version: 1, origin, publications }
  },

  async bundle(origin, version, output) {
    const answer = await servedAnswer(origin)
    if (answer?.answer !== 'index') return otherwise(answer)
    const publication = answer.publications.find((entry) => entry.version === version)
    if (!publication)
      throw new ServedRefusal({
        code: 'PUBLICATION_NOT_FOUND',
        message: `${origin} has no Publication ${version}.`,
      })
    const { bytes } = await encoded(origin, publication.stage)
    await writeFile(output, bytes)
    return {
      format: 'astrale.registry-bundle',
      version: 1,
      publication: { origin, version },
      bundle: { digest: sha256(bytes), mediaType: 'application/octet-stream', size: bytes.length },
    }
  },
}

const servedRegistry = createCliSessionRegistry({
  registry: {
    withSession: (work) => work(served as HostAdminSession),
    refusal: (cause) =>
      cause instanceof ServedRefusal ? cause.refusal : studioHost().registry.refusal(cause),
  },
})

export function adaptRegistry(session: RegistryPort): RegistryPort {
  const isServed = async (origin: string) => (await servedAnswer(origin)) !== undefined
  return {
    async indexes(origins) {
      const mine = await Promise.all(origins.map(isServed))
      const ours = origins.filter((_, index) => mine[index])
      const theirs = origins.filter((_, index) => !mine[index])
      const answers = await Promise.all([
        ours.length > 0 ? servedRegistry.indexes(ours) : new Map(),
        theirs.length > 0 ? session.indexes(theirs) : new Map(),
      ])
      return new Map(answers.flatMap((answer) => [...answer]))
    },
    async bundle(origin, version, file) {
      return (await isServed(origin))
        ? servedRegistry.bundle(origin, version, file)
        : session.bundle(origin, version, file)
    },
    domains: () => session.domains(),
  }
}
