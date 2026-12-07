/**
 * What Live's Overview draws of the Domains an instance runs, read from what runs there, never
 * from the Project's code: what each one depends on, as the Schema it runs declares it, and its
 * icon, the one that Schema draws, else the logo its release carries. Where the instance gives no
 * Schema for a Domain, what it depends on is unknown, never nothing.
 */
import type { LiveReader } from '../../shared/contracts/live'
import type { InstanceMap, InstanceMapDomain } from '../../shared/contracts/project'
import type { InstalledRevision, InstalledSchemaDocument, InstanceAnswer } from '../instances/live'
import type { VersionsContext } from '../workspace/versions/context'

import { domainIconOf } from '../../shared/schema/domain-icon'
import { installedOn, installedSchemaOf } from '../instances/live'
import { asJsonRecord } from '../json'
import { mapLimit } from '../reads/limits'
import { dependenciesOf } from '../workspace/versions/local'
import { readRelease } from './release'

/** How many installed Schemas are read at once. */
const READS = 6

export interface InstanceMapReads {
  installed(reader: LiveReader): Promise<InstanceAnswer<InstalledRevision[]>>
  schema(reader: LiveReader, origin: string): Promise<InstanceAnswer<InstalledSchemaDocument>>
  /** the logo a release carries, admitted only under its digest; none when it carries none */
  logo(release: { url: string; digest: string }): Promise<string | undefined>
}

/** The Domains `reader` sees on its instance, each with what it depends on and its icon. */
export async function instanceMap(
  reader: LiveReader,
  reads: InstanceMapReads,
): Promise<InstanceMap> {
  const listed = await reads.installed(reader)
  if (!listed.ok) return { ok: false, domains: [], error: listed.message }
  const domains = await mapLimit(listed.value, READS, (one) => domainOf(reader, one, reads))
  return {
    ok: true,
    domains: domains.sort((left, right) => left.origin.localeCompare(right.origin)),
  }
}

async function domainOf(
  reader: LiveReader,
  one: InstalledRevision,
  reads: InstanceMapReads,
): Promise<InstanceMapDomain> {
  const schema = await reads.schema(reader, one.origin)
  const root = schema.ok ? asJsonRecord(schema.value.document.root) : undefined
  const icon = schema.ok
    ? domainIconOf(
        {
          ir: null,
          schemaRoot: schema.value.document.root,
          schemaClosure: schema.value.document.closure,
        },
        one.origin,
      )
    : undefined
  const logo = icon === undefined && one.release ? await reads.logo(one.release) : undefined
  const drawn = icon ?? logo
  return {
    origin: one.origin,
    ...(root === undefined
      ? {}
      : {
          dependencies: dependenciesOf(root.dependencies).map(({ alias, origin }) => ({
            alias,
            origin,
          })),
        }),
    ...(drawn === undefined ? {} : { icon: drawn }),
  }
}

/** Logos already read, by release digest: a release under one digest never changes. */
const logos = new Map<string, Promise<string | undefined>>()

/** The instance's own reads, through the reader's lease; logos from the deployments that serve them. */
export function instanceMapReads(versions: () => VersionsContext): InstanceMapReads {
  return {
    installed: installedOn,
    schema: installedSchemaOf,
    logo: ({ url, digest }) => {
      let read = logos.get(digest)
      if (read === undefined) {
        read = readRelease(versions().deployment, { url, releaseDigest: digest }).then((answer) => {
          const logo = 'release' in answer ? answer.release.manifest?.logo : undefined
          // a release that could not be read is read again next time
          if (!('release' in answer)) logos.delete(digest)
          return typeof logo === 'string' && logo.length > 0 ? logo : undefined
        })
        logos.set(digest, read)
      }
      return read
    },
  }
}
