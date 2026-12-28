import type { ClientSession } from '@astrale-os/sdk/client/session'

import type { AstraleError } from '../../../errors.js'
import type { AdminGraphQueryApi, NodePage } from '../../graph/.spec/api.js'

export type RegistryDigest = `sha256:${string}`

export interface PublicationBundleV1 {
  readonly digest: RegistryDigest
  readonly mediaType: string
  readonly size: number
}

export interface PublicationDependencyV1 {
  readonly origin: string
  readonly revision: string
}

export interface PublicationSummaryV1 {
  readonly version: string
  readonly url: string
  readonly releaseDigest: RegistryDigest
  readonly buildDigest: RegistryDigest
  readonly schemaRevision: string
  readonly dependencies: readonly PublicationDependencyV1[]
  readonly commit?: string
  readonly dirty: boolean
  readonly yanked: boolean
  readonly publishedAt: string
}

export interface RegistryIndexV1 {
  readonly format: 'astrale.registry-index'
  readonly version: 1
  readonly origin: string
  readonly publications: readonly PublicationSummaryV1[]
}

export interface RegistryBundleV1 {
  readonly format: 'astrale.registry-bundle'
  readonly version: 1
  readonly publication: { readonly origin: string; readonly version: string }
  readonly bundle: PublicationBundleV1
}

export interface PublishRequestV1 {
  readonly format: 'astrale.registry-publish-request'
  readonly version: 1
  readonly publication: {
    readonly origin: string
    readonly version: string
    readonly url: string
    readonly releaseDigest: RegistryDigest
    readonly commit?: string
    readonly dirty: boolean
  }
}

export type PublishRetentionV1 = 'marked' | 'failed' | 'not-applicable'

export interface PublishResultV1 {
  readonly format: 'astrale.registry-publish-result'
  readonly version: 1
  readonly status: 'created' | 'unchanged'
  readonly publication: PublicationSummaryV1
  readonly retention: PublishRetentionV1
}

export interface YankResultV1 {
  readonly format: 'astrale.registry-yank-result'
  readonly version: 1
  readonly status: 'changed' | 'unchanged'
  readonly publication: PublicationSummaryV1
}

export interface ClaimResultV1 {
  readonly format: 'astrale.registry-claim-result'
  readonly version: 1
  readonly origin: string
}

type RegistryErrorCode =
  | 'REGISTRY_DOMAIN_NOT_FOUND'
  | 'REGISTRY_ORIGIN_CLAIMED'
  | 'REGISTRY_ORIGIN_RESERVED'
  | 'REGISTRY_ORIGIN_NOT_PROVEN'
  | 'REGISTRY_REFUSED'
  | 'PUBLICATION_NOT_FOUND'
  | 'REGISTRY_FORBIDDEN'
  | 'REGISTRY_UNAVAILABLE'
  | 'PUBLICATION_VERSION_CONFLICT'
  | 'PUBLICATION_RELEASE_MISMATCH'
  | 'PUBLICATION_RELEASE_UNREACHABLE'
  | 'PUBLICATION_VERSION_INVALID'

export declare class RegistryError extends AstraleError {
  constructor(
    code: RegistryErrorCode,
    message: string,
    details?: Readonly<Record<string, unknown>>,
    options?: ErrorOptions,
  )
  readonly details?: Readonly<Record<string, unknown>>
}

export interface DeploymentReader {
  readonly fetch: (input: string, init: RequestInit) => Promise<Response>
  readonly timeoutMs: number
}

export interface AdminRegistryContext {
  readonly session: Pick<ClientSession, 'call'>
  readonly graph: AdminGraphQueryApi
  readonly deployment?: Partial<DeploymentReader>
}

export interface AdminRegistryApi {
  index(origin: string): Promise<RegistryIndexV1>
  publications(
    origins: readonly string[],
  ): Promise<ReadonlyMap<string, readonly PublicationSummaryV1[]>>
  claim(origin: string): Promise<ClaimResultV1>
  bundle(origin: string, version: string, output: string): Promise<RegistryBundleV1>
  domains(page: { readonly size: number; readonly after?: string }): Promise<NodePage>
  publish(request: PublishRequestV1): Promise<PublishResultV1>
  yank(
    origin: string,
    version: string,
    options?: { readonly undo?: boolean },
  ): Promise<YankResultV1>
}

export function connectAdminRegistry(context: AdminRegistryContext): AdminRegistryApi
export function publishRequest(input: unknown): PublishRequestV1
export function exactPublicationReference(input: string): {
  readonly origin: string
  readonly version: string
}
export function registryOrigin(input: string): string
export function registryFailure(error: unknown, action: 'read' | 'change' | 'claim'): AstraleError
export function compareVersions(left: string, right: string): number
