/**
 * What the Studio asks of the Admin registry, and nothing more: three reads. Whoever answers holds
 * the caller's credential; the Studio only ever holds the answers. Every answer is a `Remote`, so
 * an origin the registry refused, one it does not carry and one no one answered for stay apart.
 *
 * `indexes` answers many origins in one question: one Admin session reads them all, so a Project
 * of N Domains costs one session, not N.
 */
import type { RegistryDomains, RegistryIndex, Remote } from '../../../../shared/contracts/versions'

export interface BundleWritten {
  /** The bundle's digest, as its Publication records it and as the bytes written were checked. */
  digest: string
  size: number
}

export interface RegistryPort {
  /** Every Publication of each origin the caller may read: one answer per origin asked. */
  indexes(origins: readonly string[]): Promise<ReadonlyMap<string, Remote<RegistryIndex>>>
  /** One Publication's bundle, written to `file` once its digest and size are verified. */
  bundle(origin: string, version: string, file: string): Promise<Remote<BundleWritten>>
  /** The registry's Domains the caller may observe. */
  domains(): Promise<Remote<RegistryDomains>>
}
