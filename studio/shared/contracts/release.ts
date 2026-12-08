/**
 * What a Domain's release says of what it serves and what it needs, as Studio reads it for a Domain
 * it holds no code of: a Publication, read from the `release.json` its deployment serves, and a
 * Domain installed on an instance, read from what the instance recorded when it installed it.
 *
 * Every callable is keyed as the overlay keys callables: `Class.method` or the function's name for
 * the Domain's own, and the full key (`<origin>:class.<Class>.<method>`, `<origin>:function.<name>`)
 * for another Domain's.
 */

/** One HTTP route the release serves: a request at `href` calls `callable`. */
export interface ReleaseRoute {
  name: string
  /** `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, or `*` for any */
  method: string
  href: string
  callable: string
}

/** One scope the Domain asks of the instance, for the whole Domain. */
export type ReleaseScope =
  | { kind: 'call'; callable: string }
  | {
      kind: 'class'
      class: { origin: string; name: string }
      /** `create`, `read`, `traverse`, `update`, `delete`, in that order */
      operations: string[]
    }

/** A Core Node by the Domain that declares it and its name: `kernel.astrale.ai` · `reader`. */
export interface CoreNodeRef {
  origin: string
  name: string
}

/** Who holds or grants a Role: the installed Domain itself, or a Core Node (a Role or an Identity). */
export type RoleHolder = { kind: 'domain' } | ({ kind: 'node' } & CoreNodeRef)

/**
 * One Role the Domain's release binds (`requirements({ roles })`): each member extends it, so a
 * holder of the member holds the Role; each granter may grant and revoke it.
 */
export interface RoleBinding {
  role: CoreNodeRef
  members: RoleHolder[]
  granters: RoleHolder[]
}

/**
 * What a Domain's release requires of the instance (`requirements({ roles, scopes })`): the Roles
 * it binds and the scopes it asks, none of either for a Domain that requires nothing (`declared`);
 * or what cannot be known of them, and why (`unknown`).
 */
export type DomainRequirements =
  | { status: 'declared'; roles: RoleBinding[]; scopes: ReleaseScope[] }
  | { status: 'unknown'; reason: string }

export interface ReleaseFacts {
  /** the Domain's own Methods and functions its release binds to code */
  implemented: string[]
  /** the Domain's own Views its release serves, by name */
  views: Array<{ name: string; href: string }>
  /** absent when no `release.json` was read: an instance names none for a Domain it installed from a local build */
  routes?: ReleaseRoute[]
  scopes: ReleaseScope[]
  /** the Roles it binds; none for a release published before Roles */
  roles: RoleBinding[]
}
