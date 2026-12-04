import type { DomainAnatomy, ViewInfo } from '../../shared/contracts/schema'

/**
 * The anatomy of a Domain read without its project: its origin, and the Views a Schema extension
 * lists, if any. No client, env or integration comes with a Schema alone. The Kernel's, a
 * Publication's and an installed Domain's.
 */
export function schemaOnlyAnatomy(origin: string, views: ViewInfo[] = []): DomainAnatomy {
  return {
    overview: { origin, adapter: 'unknown', requires: [], astraleDeps: {}, schemaDir: '' },
    views,
    client: { shell: [], features: [], routes: {}, present: false },
    env: [],
    detectedIntegrations: [],
  }
}
