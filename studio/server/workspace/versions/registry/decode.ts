/**
 * The registry's documents as the Studio admits them, whole or not at all: an index
 * (`astrale.registry-index` v1) and a bundle receipt (`astrale.registry-bundle` v1). One unreadable
 * entry rejects its document.
 */
import type {
  PublicationSummary,
  PublishedDependency,
  RegistryIndex,
} from '../../../../shared/contracts/versions'

import { isSchemaRevision } from '../../../../shared/contracts/schema'
import {
  asBoolean,
  asJsonArray,
  asJsonRecord,
  asString,
  type JsonRecord,
} from '../../../../shared/json'

/** `RegistryIndexV1`, whole or not at all. */
export function decodeRegistryIndex(value: unknown): RegistryIndex | undefined {
  const document = asJsonRecord(value)
  const origin = asString(document?.origin)
  const entries = asJsonArray(document?.publications)
  if (
    document?.format !== 'astrale.registry-index' ||
    document.version !== 1 ||
    origin === undefined ||
    entries === undefined
  ) {
    return undefined
  }
  const publications: PublicationSummary[] = []
  for (const entry of entries) {
    const publication = decodePublication(asJsonRecord(entry))
    if (publication === undefined) return undefined
    publications.push(publication)
  }
  return { origin, publications }
}

function decodePublication(entry: JsonRecord | undefined): PublicationSummary | undefined {
  const version = asString(entry?.version)
  const url = asString(entry?.url)
  const releaseDigest = asString(entry?.releaseDigest)
  const buildDigest = asString(entry?.buildDigest)
  const schemaRevision = entry?.schemaRevision
  const dirty = asBoolean(entry?.dirty)
  const yanked = asBoolean(entry?.yanked)
  const publishedAt = asString(entry?.publishedAt)
  const commit = entry?.commit
  const dependencyEntries = asJsonArray(entry?.dependencies)
  if (
    version === undefined ||
    url === undefined ||
    releaseDigest === undefined ||
    buildDigest === undefined ||
    !isSchemaRevision(schemaRevision) ||
    dirty === undefined ||
    yanked === undefined ||
    publishedAt === undefined ||
    (commit !== undefined && typeof commit !== 'string') ||
    dependencyEntries === undefined
  ) {
    return undefined
  }
  const dependencies: PublishedDependency[] = []
  for (const dependency of dependencyEntries) {
    const record = asJsonRecord(dependency)
    const origin = asString(record?.origin)
    const revision = record?.revision
    if (origin === undefined || !isSchemaRevision(revision)) return undefined
    dependencies.push({ origin, revision })
  }
  return {
    version,
    url,
    releaseDigest,
    buildDigest,
    schemaRevision,
    dependencies,
    ...(commit === undefined ? {} : { commit }),
    dirty,
    yanked,
    publishedAt,
  }
}

/** `RegistryBundleV1` for exactly the Publication asked, with the digest it was verified against. */
export function isBundleDocument(
  value: unknown,
  origin: string,
  version: string,
): value is { bundle: { digest: string; size: number } } {
  const document = asJsonRecord(value)
  const publication = asJsonRecord(document?.publication)
  const bundle = asJsonRecord(document?.bundle)
  return (
    document?.format === 'astrale.registry-bundle' &&
    document.version === 1 &&
    publication?.origin === origin &&
    publication.version === version &&
    typeof bundle?.digest === 'string' &&
    typeof bundle.size === 'number'
  )
}
