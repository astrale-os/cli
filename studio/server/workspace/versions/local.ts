/**
 * What a workspace Domain is on disk: its package, the Schema revision its installed SDK admits,
 * the icon its Schema declares, its git provenance, the Environments its Project declares and what
 * each sets of the environment its Runtime declares, names only.
 * Nothing here touches the network or starts a process: git is read by the caller, once per
 * repository.
 */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { SchemaRevision, StudioSchemaBundle } from '../../../shared/contracts/schema'
import type { DomainLocal, PublishedDependency } from '../../../shared/contracts/versions'
import type { DomainHandle } from '../../domain/registry'
import type { VersionsContext } from './context'

import { isSchemaRevision, triggersOf } from '../../../shared/contracts/schema'
import { domainIconOf } from '../../../shared/schema/domain-icon'
import { environmentSettings } from '../../domain/environment-settings'
import { analyzeProjectConfig } from '../../domain/registry'
import { unreadSchemaReason } from '../../introspect/bundle'
import { asJsonRecord, asString, parseJson } from '../../json'
import { commitOf, type GitTree } from '../git'

/** What the sources are now: the version Publish would give them and their Schema revision. */
type DomainSources = Pick<
  DomainLocal,
  | 'origin'
  | 'icon'
  | 'packageName'
  | 'declared'
  | 'revision'
  | 'revisionError'
  | 'triggers'
  | 'dependencies'
  | 'environment'
>

export async function readSources(
  context: VersionsContext,
  handle: DomainHandle,
): Promise<DomainSources> {
  return (await readSourcesWithBundle(context, handle)).sources
}

async function readSourcesWithBundle(
  context: VersionsContext,
  handle: DomainHandle,
): Promise<{ sources: DomainSources; bundle: StudioSchemaBundle | null }> {
  const manifest = readManifest(handle.root)
  let bundle: StudioSchemaBundle | null = null
  let readError: string | undefined
  try {
    bundle = await context.bundle(handle.id)
  } catch (error) {
    readError = error instanceof Error ? error.message : String(error)
  }
  const revision = admittedRevision(bundle)
  const root = asJsonRecord(bundle?.schemaRoot)
  const { name, version } = await manifest
  const origin = asString(root?.origin) ?? bundle?.ir?.domain ?? null
  const icon = origin === null ? undefined : domainIconOf(bundle, origin)
  const triggers = bundle?.ir ? triggersOf(bundle.ir).length : 0
  const environment = bundle?.overlay.environment
  const sources: DomainSources = {
    origin,
    ...(icon === undefined ? {} : { icon }),
    ...(triggers > 0 ? { triggers } : {}),
    packageName: name,
    declared: version,
    revision,
    ...(revision === null ? { revisionError: readError ?? revisionErrorOf(bundle) } : {}),
    dependencies: dependenciesOf(root?.dependencies).map((dependency) => {
      const drawn = domainIconOf(bundle, dependency.origin)
      return drawn === undefined ? dependency : { ...dependency, icon: drawn }
    }),
    ...(environment === undefined ? {} : { environment }),
  }
  return { sources, bundle }
}

/** The Domain's local facts; `tree` is the working tree it stands in, as git last read it. */
export async function readLocal(
  context: VersionsContext,
  handle: DomainHandle,
  tree: GitTree | null,
): Promise<DomainLocal> {
  const { sources, bundle } = await readSourcesWithBundle(context, handle)
  const { environments, sets } = analyzeProjectConfig(handle.root)
  const declared = sources.environment
  return {
    domainId: handle.id,
    ...sources,
    git: tree === null ? null : commitOf(tree),
    environments:
      declared?.status === 'declared'
        ? {
            ...environments,
            environments: environments.environments.map((environment) => ({
              ...environment,
              settings: environmentSettings({
                root: handle.root,
                environment: environment.name,
                sets: sets[environment.name] ?? null,
                names: declared.names,
                integrations: bundle?.overlay.integrations ?? [],
              }),
            })),
          }
        : environments,
  }
}

async function readManifest(
  root: string,
): Promise<{ name: string | null; version: string | null }> {
  const text = await readFile(join(root, 'package.json'), 'utf8').catch(() => undefined)
  const manifest = text === undefined ? undefined : asJsonRecord(parseJson(text))
  return { name: asString(manifest?.name) ?? null, version: asString(manifest?.version) ?? null }
}

function admittedRevision(bundle: StudioSchemaBundle | null): SchemaRevision | null {
  return bundle?.schemaMode === 'canonical-admitted' && isSchemaRevision(bundle.schemaRevision)
    ? bundle.schemaRevision
    : null
}

function revisionErrorOf(bundle: StudioSchemaBundle | null): string {
  if (bundle === null || bundle.error) return unreadSchemaReason(bundle)
  if (bundle.schemaMode === 'canonical-preview') {
    return 'The Domain’s installed SDK does not admit its current Schema.'
  }
  return 'The Schema could not be read.'
}

/** The dependencies a Schema document declares, under their aliases, in alias order. */
export function dependenciesOf(value: unknown): Array<PublishedDependency & { alias: string }> {
  const record = asJsonRecord(value) ?? {}
  return Object.keys(record)
    .sort()
    .flatMap((alias) => {
      const entry = asJsonRecord(record[alias])
      const origin = asString(entry?.origin)
      const revision = entry?.revision
      return origin !== undefined && isSchemaRevision(revision) ? [{ alias, origin, revision }] : []
    })
}

/** The workspace Domain whose Schema has `origin`, reading a Schema only for a Domain not read yet. */
export async function findWorkspaceDomain(
  context: VersionsContext,
  origin: string,
): Promise<DomainHandle | undefined> {
  const domains = context.domains()
  const known = domains.find((handle) => handle.origin === origin)
  if (known) return known
  for (const handle of domains) {
    if (handle.origin !== undefined) continue
    if ((await readSources(context, handle)).origin === origin) return handle
  }
  return undefined
}
