import type { Input } from '@astrale-os/sdk/client'
import type { ClientSession, SessionRequestOptions } from '@astrale-os/sdk/client/session'
import type { ClassRef, MethodKey } from '@astrale-os/sdk/schema'

import { call } from '@astrale-os/sdk/client'
import { Path } from '@astrale-os/sdk/graph/path'
import { K, PropertyKey } from '@astrale-os/sdk/schema'

const origin = 'admin.astrale.ai'

function classRef(name: string): ClassRef {
  return Object.freeze({ origin, kind: 'class', name }) as ClassRef
}

const Fleet = classRef('Fleet')
const Domain = classRef('Domain')
const Instance = classRef('Instance')
const Invitation = classRef('Invitation')
const Publication = classRef('Publication')

export const AdminContract = Object.freeze({
  origin,
  classes: Object.freeze({
    Fleet,
    Domain,
    Instance,
    Invitation,
    Publication,
  }),
  edges: Object.freeze({
    fleetContains: classRef('fleet_contains'),
    publicationOfDomain: classRef('publication_of_domain'),
  }),
  policies: Object.freeze({
    administerFleet: Object.freeze({ origin, kind: 'policy', name: 'AdministerFleet' } as const),
    useFleet: Object.freeze({ origin, kind: 'policy', name: 'UseFleet' } as const),
    /**
     * Ownership in the Admin sense: the Instance's owner or, for Admin's own Instance only, the
     * administrators of the `admin` Fleet. It gates `Instance.retrieveRootToken`.
     */
    ownInstanceOrAdministerAdminInstance: Object.freeze({
      origin,
      kind: 'policy',
      name: 'OwnInstanceOrAdministerAdminInstance',
    } as const),
  }),
  properties: Object.freeze({
    domain: Object.freeze({
      origin: PropertyKey.of(Domain, 'origin'),
      name: K.classes.Named.properties.name.key,
      discoveryUrl: PropertyKey.of(Domain, 'discoveryUrl'),
      description: K.classes.Descriptable.properties.description.key,
      createdAt: K.classes.Timestamped.properties.createdAt.key,
      updatedAt: K.classes.Timestamped.properties.updatedAt.key,
    }),
    instance: Object.freeze({
      slug: PropertyKey.of(Instance, 'slug'),
      operationId: PropertyKey.of(Instance, 'provisioningOperationId'),
      url: PropertyKey.of(Instance, 'url'),
      homeUrl: PropertyKey.of(Instance, 'homeUrl'),
      issuer: PropertyKey.of(Instance, 'childIssuer'),
      organizationId: PropertyKey.of(Instance, 'organizationId'),
      state: PropertyKey.of(Instance, 'state'),
      phase: PropertyKey.of(Instance, 'phase'),
      failure: PropertyKey.of(Instance, 'failure'),
      createdAt: K.classes.Timestamped.properties.createdAt.key,
      updatedAt: K.classes.Timestamped.properties.updatedAt.key,
    }),
    publication: Object.freeze({
      version: PropertyKey.of(Publication, 'version'),
      deploymentUrl: PropertyKey.of(Publication, 'deploymentUrl'),
      releaseDigest: PropertyKey.of(Publication, 'releaseDigest'),
      buildDigest: PropertyKey.of(Publication, 'buildDigest'),
      schemaRevision: PropertyKey.of(Publication, 'schemaRevision'),
      dependencies: PropertyKey.of(Publication, 'dependencies'),
      commit: PropertyKey.of(Publication, 'commit'),
      dirty: PropertyKey.of(Publication, 'dirty'),
      yankedAt: PropertyKey.of(Publication, 'yankedAt'),
      createdAt: K.classes.Timestamped.properties.createdAt.key,
    }),
  }),
})

/** Invoke one stable Admin static Method without schema discovery or reflection. */
export function callAdminStaticMethod(
  session: Pick<ClientSession, 'call'>,
  owner: ClassRef,
  method: string,
  input: Input,
  options?: SessionRequestOptions,
): Promise<unknown> {
  return session.call(call(Path.staticMethod(Path.project(owner), method), input), options)
}

/** Invoke one stable Admin instance Method without schema discovery or reflection. */
export function callAdminMethod(
  session: Pick<ClientSession, 'call'>,
  receiver: Path,
  method: MethodKey,
  input: Input,
  options?: SessionRequestOptions,
): Promise<unknown> {
  return session.call(call(Path.instanceMethod(receiver, method), input), options)
}
