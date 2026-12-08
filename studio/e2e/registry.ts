/**
 * The registry an E2E run reads. The Studio server's registry (`registry-adapter.ts`) answers its
 * reads of an origin, its index and a Publication's bundle, and the release its deployment serves,
 * from one file per origin that a spec writes here. An origin with no file reaches the CLI's own session, which this run's fresh home
 * has signed in to nothing, so it answers "signed out". Nothing reaches the network.
 */
import type { HttpRoute, ScopeBinding } from '@astrale-os/sdk/release'
import type { APIRequestContext } from '@playwright/test'

import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { publishedDomainId } from '../shared/contracts/versions'

export const REGISTRY_DIR = join(import.meta.dirname, '..', 'test-results', 'registry')

/** The origin the fixture's Crm depends on and the Project does not hold. */
export const PAYMENTS = 'payments.studio-demo.astrale.ai'

/**
 * The fixture's Payments Classes at three stages, published under the origin served: before
 * Payouts were declared, as the fixture declares them (for Payments, the very Schema Crm is built
 * against), and with a Refund Class added, whose Methods `issue` and `cancel`, a function
 * `refundsDue` and two Views, `refunds` and `disputes`, come with it.
 */
export type SchemaStage = 'before-payouts' | 'as-built' | 'with-refunds'

/**
 * The release a Publication's deployment serves, keyed as a release keys it under the origin
 * served: its callables as `class.<Class>.method.<name>` or `function.<name>`, its Views as
 * `view.<name>`, each route at a path of the deployment.
 */
export interface ServedRelease {
  callables?: string[]
  views?: string[]
  routes?: Array<Omit<HttpRoute, 'href' | 'callable'> & { path: string; callable: string }>
  scopes?: ScopeBinding[]
}

export interface ServedPublication {
  version: string
  stage: SchemaStage
  publishedAt: string
  yanked?: boolean
  /** what its deployment serves as its release; without, it serves none (a 404) */
  release?: ServedRelease
}

/** What the registry answers of one origin. */
export type RegistryAnswer =
  /** its Publications, newest first, as the registry lists them */
  | { answer: 'index'; publications: ServedPublication[] }
  /** a refusal, as the CLI composes it for a coded registry error */
  | { answer: 'refusal'; code: string; message: string; details?: Record<string, unknown> }
  /** a document no Studio can read */
  | { answer: 'unreadable' }

export const registryFile = (origin: string): string => join(REGISTRY_DIR, `${origin}.json`)

/**
 * Serve these origins from now on, each as it says, and have the Studio read the Project again, as
 * a read again does once the registry answers: the Project read holds what it last read, an
 * earlier spec's "signed out" included, until its facts outlive their freshness.
 */
export async function serveRegistry(
  request: APIRequestContext,
  answers: Record<string, RegistryAnswer>,
): Promise<void> {
  await mkdir(REGISTRY_DIR, { recursive: true })
  for (const [origin, answer] of Object.entries(answers))
    await writeFile(registryFile(origin), JSON.stringify(answer))
  await readProjectAgain(request)
}

/**
 * Serve nothing any more, and make the server forget what it was served: a fresh read of each
 * origin, and of the Project, now reaches the CLI's own session, whose "signed out" the server
 * does not keep.
 */
export async function clearRegistry(
  request: APIRequestContext,
  origins: readonly string[],
): Promise<void> {
  await rm(REGISTRY_DIR, { recursive: true, force: true })
  for (const origin of origins) {
    const id = publishedDomainId(origin, '0.0.0')
    await request.get(`/api/domain/${encodeURIComponent(id)}/bundle?fresh=1`)
  }
  await readProjectAgain(request)
}

/** Have the Studio read the Project again, as the bar's refresh does. */
export async function readProjectAgain(request: APIRequestContext): Promise<void> {
  const answer = await request.post('/api/project/refresh', { data: { fresh: true } })
  if (!answer.ok()) throw new Error(`The Project was not read again: ${answer.status()}`)
}
