import type { DomainAnatomy } from '../../shared/contracts/schema'

/**
 * The anatomy of a Domain read without its project: its origin alone. Neither a Schema nor its
 * behavior data lists a View's pages or a client route. The Kernel's, a Publication's and an
 * installed Domain's.
 */
export function schemaOnlyAnatomy(origin: string): DomainAnatomy {
  return { origin, views: [], routes: {} }
}
