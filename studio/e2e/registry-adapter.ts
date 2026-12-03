import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * The registry the E2E server reads (see `server.ts`): the Studio's own, in this process, except
 * for the origins `registry.ts` serves. Those are answered by an Admin registry of this file's,
 * read through the adapter the Studio reads Admin with (`createCliSessionRegistry`), so a served
 * answer is decoded, refused and taken as a bundle receipt exactly as Admin's is. A served bundle
 * holds the fixture's Payments Classes at one stage, under the origin served, encoded by the
 * fixture's own SDK. Every other read reaches the CLI's own session, which this run's fresh home
 * has signed in to nothing. Nothing reaches the network.
 */
import type { AdminRegistryApi } from '../../src/admin/registry'
import type { ConnectionContext } from '../../src/connection'
import type { RegistryPort } from '../server/workspace/versions/registry/port'

import { RegistryError } from '../../src/admin/registry'
import { createCliSessionRegistry } from '../server/workspace/versions/registry/cli-session'
import { PAYMENTS, registryFile, type RegistryAnswer, type SchemaStage } from './registry'

const FIXTURE = join(import.meta.dir, 'fixture')

const sha256 = (bytes: Uint8Array | string) =>
  `sha256:${createHash('sha256').update(bytes).digest('hex')}`

async function servedAnswer(origin: string): Promise<RegistryAnswer | undefined> {
  const text = await readFile(registryFile(origin), 'utf8').catch(() => undefined)
  return text === undefined ? undefined : (JSON.parse(text) as RegistryAnswer)
}

/**
 * Admin's answer to a read of an origin served without an index: its refusal, thrown as the
 * registry client throws it, or a document that is neither what was asked nor a refusal.
 */
function otherwise<T>(answer: Exclude<RegistryAnswer, { answer: 'index' }> | undefined): T {
  // a spec names any code the CLI may compose, its connection's included
  if (answer?.answer === 'refusal')
    throw new RegistryError(answer.code as never, answer.message, answer.details)
  return { neither: 'index nor error' } as T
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
  const { PaymentsSchema } = await import(join(FIXTURE, 'schema', 'external.ts'))
  const { string } = await import(join(FIXTURE, 'schema', 'values.ts'))
  const { icons } = await import(join(FIXTURE, 'schema', 'icons.ts'))
  const declared = (description: string, property: string) =>
    sdk.nodeClass({
      policies: { read: true },
      description,
      icon: icons.payment,
      properties: { [property]: string },
    })
  const classes = () => {
    const PaymentProcessor = declared(
      'An external provider that processes customer payments.',
      'name',
    )
    if (stage === 'before-payouts') return { PaymentProcessor }
    const Payout = declared('A transfer of settled funds to the merchant.', 'reference')
    if (stage === 'as-built') return { PaymentProcessor, Payout }
    const Refund = declared('Money returned to a customer for a settled payment.', 'reference')
    return { PaymentProcessor, Payout, Refund }
  }
  const authored =
    origin === PAYMENTS && stage === 'as-built'
      ? PaymentsSchema
      : sdk.defineSchema(origin, { name: 'Test Domain', classes: classes() })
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

// ─── The served registry ───────────────────────────────────────────────────────

const served: Pick<AdminRegistryApi, 'index' | 'bundle'> = {
  async index(origin) {
    const answer = await servedAnswer(origin)
    if (answer?.answer !== 'index') return otherwise(answer)
    const publications = []
    for (const publication of answer.publications) {
      const schema = await encoded(origin, publication.stage)
      publications.push({
        version: publication.version,
        url: `https://registry.e2e.invalid/${origin}/${publication.version}`,
        releaseDigest: sha256(`release ${origin}@${publication.version} ${schema.revision}`),
        buildDigest: sha256(`build ${origin}@${publication.version}`),
        schemaRevision: schema.revision,
        dependencies: schema.dependencies,
        dirty: false,
        yanked: publication.yanked === true,
        publishedAt: publication.publishedAt,
      })
    }
    return { format: 'astrale.registry-index', version: 1, origin, publications } as never
  },

  async bundle(origin, version, output) {
    const answer = await servedAnswer(origin)
    if (answer?.answer !== 'index') return otherwise(answer)
    const publication = answer.publications.find((entry) => entry.version === version)
    if (!publication)
      throw new RegistryError('PUBLICATION_NOT_FOUND', `${origin} has no Publication ${version}.`)
    const { bytes } = await encoded(origin, publication.stage)
    await writeFile(output, bytes)
    return {
      format: 'astrale.registry-bundle',
      version: 1,
      publication: { origin, version },
      bundle: { digest: sha256(bytes), mediaType: 'application/octet-stream', size: bytes.length },
    } as never
  },
}

const servedRegistry = createCliSessionRegistry({
  open: (work) => work(served as AdminRegistryApi, {} as ConnectionContext),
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
