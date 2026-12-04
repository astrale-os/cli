/**
 * The Project level's one service: the Project read (every Project Domain's local facts, where
 * it stands and its dependencies), what changed since a Domain's last Publication, the
 * compatibility of its dependencies, the registry, and Publish. Every part shares one registry
 * reader, so one index read serves every question asked of it.
 */
import type { StudioEvent } from '../../../shared/contracts/runtime'

import { observe } from '../../api/sse'
import { createChangeJudge, type ChangeJudge } from './changes'
import { defaultVersionsContext, type VersionsContext } from './context'
import { createCompatibilityJudge, type CompatibilityJudge } from './judge'
import { createProjectReader, type ProjectReader } from './project'
import { createPublisher, type Publisher } from './publish'
import { createPublishedViewer, type PublishedViewer } from './published'
import { createRegistryReader, type RegistryReader } from './registry/reader'

export interface Versions {
  registry: RegistryReader
  project: ProjectReader
  changes: ChangeJudge
  compatibility: CompatibilityJudge
  published: PublishedViewer
  publisher: Publisher
}

export function createVersions(context: VersionsContext): Versions {
  const registry = createRegistryReader(context.registry, context)
  const project = createProjectReader(context, registry)
  const changes = createChangeJudge(context, registry)
  return {
    registry,
    project,
    changes,
    compatibility: createCompatibilityJudge(context, registry),
    published: createPublishedViewer(context, registry),
    publisher: createPublisher(context, registry, changes, project),
  }
}

/**
 * The Domains whose sources an event says changed: one, every one (`'all'`), or none. Their
 * Schema, their files, their configuration, or the Project's list of Domains.
 */
function sourcesChangedBy(event: StudioEvent): string | 'all' | undefined {
  switch (event.type) {
    case 'schema-diff':
    case 'anatomy-diff':
    case 'datasets':
      return event.domainId
    case 'project-domains':
    case 'folder':
      return 'all'
    default:
      return undefined
  }
}

let shared: Versions | undefined

/**
 * The process's service, over the CLI's registry session, the workspace's Domains and the bundle
 * cache. Its Project read follows the server's own announcements of changed sources.
 */
export function versions(): Versions {
  if (shared) return shared
  const service = createVersions(defaultVersionsContext)
  observe((event) => {
    const changed = sourcesChangedBy(event)
    if (changed !== undefined) service.project.changed(changed === 'all' ? undefined : changed)
  })
  return (shared = service)
}

/** The Domains a Publish is running for; none before the service is first asked for. */
export const publishing = (): string[] => shared?.publisher.running() ?? []
