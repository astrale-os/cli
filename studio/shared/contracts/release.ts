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

export interface ReleaseFacts {
  /** the Domain's own Methods and functions its release binds to code */
  implemented: string[]
  /** the Domain's own Views its release serves, by name */
  views: Array<{ name: string; href: string }>
  /** absent when no `release.json` was read: an instance names none for a Domain it installed from a local build */
  routes?: ReleaseRoute[]
  scopes: ReleaseScope[]
}
