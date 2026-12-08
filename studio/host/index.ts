/**
 * The CLI, as the Studio server reaches it in process.
 *
 * Studio declares this host. The CLI that runs Studio implements it (`src/studio-host`) and hands
 * it to `runStudioServer`, and Studio's code reads it through `studioHost()`. Its members take and
 * return plain data and SDK types only: no CLI class crosses it, so Studio never needs an
 * `instanceof` on a CLI error. What Studio asks of the CLI out of process goes through the CLI's
 * public commands (`server/cli.ts`), not through this host.
 */

import type { IssuerId } from '@astrale-os/sdk/auth'
import type { JWK } from 'jose'

/**
 * The version of this interface. A change a host of the previous version would not satisfy (a new
 * required member, a removed one, a narrower type) bumps it, and `runStudioServer` refuses a host
 * of another version.
 */
export const STUDIO_HOST_VERSION = 1

export interface StudioHost {
  readonly version: typeof STUDIO_HOST_VERSION
  /** The version of the CLI that runs Studio, as it was built: what an installed update is compared with. */
  readonly cliVersion: string
  readonly instances: HostInstances
}

/** The CLI's local state, read again on each call: another terminal may have changed it. */
export interface HostInstances {
  /** The instances the CLI bookmarks, and the one it uses. */
  bookmarks(): Promise<HostBookmarks>
  /** The instance the CLI uses; `null` when it uses none or cannot read which. */
  active(): Promise<string | null>
  /** Where the CLI reaches `instance`, Admin-managed slugs resolved. */
  target(instance: string): Promise<HostTarget>
  /** The identities the CLI holds. */
  identities(): Promise<readonly HostIdentity[]>
  /** An issuer's published keys, by its discovery document at `issuer` (else at `url`). */
  issuerKeys(url: string, issuer?: string): Promise<{ issuer: string; keys: readonly JWK[] }>
  /** Which Admin record serves a Kernel, by the CLI's rule. */
  matchAdmin<R extends HostAdminRecord>(
    kernel: HostKernel,
    records: readonly R[],
  ): R | 'ambiguous' | undefined
  /** Whether an instance is the caller's, in the words the CLI says it. */
  ownershipReason(status: HostOwnership['status']): string
}

export interface HostBookmarks {
  readonly active?: string
  readonly instances: Readonly<Record<string, { readonly url?: string; readonly issuer?: string }>>
}

export interface HostTarget {
  readonly url: string
  readonly kernelIssuer: IssuerId
  /** The Domain issuer the selected identity is exchanged at. */
  readonly domainIssuer?: IssuerId
  readonly slug?: string
  readonly defaultIdentity?: string
  readonly caFile?: string
}

export interface HostIdentity {
  readonly name: string
  readonly source?: string
  readonly issuer?: string
  readonly subject?: string
}

/** Where a connection reaches its Kernel; a Kernel with no issuer is issued by its URL. */
export interface HostKernel {
  readonly url?: string | null
  readonly issuer?: string | null
}

export type InstanceState = 'provisioning' | 'ready' | 'deleting' | 'failed' | 'deleted'

/** An Admin Instance, as far as matching it to a Kernel reads it. */
export interface HostAdminRecord {
  readonly url: string
  readonly issuer?: string
  readonly state: InstanceState
}

export type HostOwnership =
  | { readonly status: 'owned' | 'not-owner'; readonly instance: string }
  | { readonly status: 'not-managed' | 'ambiguous' }
