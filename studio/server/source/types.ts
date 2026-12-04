/**
 * What a route reads a Domain through (`./index.ts`): one source, Build or Live, which says the
 * Domain's Schema bundle and anatomy as it holds them.
 */
import type { IntrospectionPriority } from '../../shared/contracts/runtime'
import type { DomainAnatomy, StudioSchemaBundle } from '../../shared/contracts/schema'
import type { DomainSourceRef } from '../../shared/contracts/source'
import type { DomainHandle } from '../domain/registry'

/** A Domain whose reads depend on the source: one of the Project's, or the Kernel. */
export type SourceTarget = { kind: 'workspace'; handle: DomainHandle } | { kind: 'kernel' }

export interface SourceRead {
  /** read again, past what the source keeps */
  fresh?: boolean
  priority?: IntrospectionPriority
}

export interface DomainSource {
  readonly ref: DomainSourceRef
  /**
   * The Domain's Schema bundle as this source holds it; null for a Project Domain the Studio no
   * longer knows. A Schema the source cannot give is a bundle without IR whose `error` says why.
   */
  bundle(target: SourceTarget, read?: SourceRead): Promise<StudioSchemaBundle | null>
  /** What the Domain's project holds beside its Schema: its Views, client and env. */
  anatomy(target: SourceTarget, read?: SourceRead): Promise<DomainAnatomy | null>
}
