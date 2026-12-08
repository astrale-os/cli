/**
 * A link into a Project's Studio, as one is written from outside it: by `astrale studio --at`, an
 * agent, a document. A place is said in words, and made the path and query of the Studio address
 * its router reads (`client/src/lib/address.ts`):
 *
 * - `project`: the Project level, `/project`.
 * - `<domain>`: a Domain's Schema, `/domain/<domain>`. A Domain is named by its origin, by its
 *   folder's name, or by its id; the Studio writes its id once it opens.
 * - `<domain>/<lens>`: under a lens: `structure`, `behavior`, `rules` or `views`.
 * - `<domain>[/<lens>]/<kind>/<name>`: one thing of the Schema, selected, under the lens it is
 *   read with unless one is named: `class/<Class>` (structure), `action/<Class>.<method>` or
 *   `action/<function>` (behavior), `policy/<name>` (rules), `view/<slug>` (views).
 * - `/<path>`: a Studio address as the Studio writes it, used as written.
 *
 * It depends on nothing.
 */

/** The questions the Schema canvas answers, as an address names them (`?lens=`). */
export const STUDIO_LENSES = ['structure', 'behavior', 'rules', 'views'] as const
export type StudioLens = (typeof STUDIO_LENSES)[number]

export const isStudioLens = (value: string | null | undefined): value is StudioLens =>
  value !== null && value !== undefined && (STUDIO_LENSES as readonly string[]).includes(value)

/** What a link selects in a Domain's Schema: the selection id it is written as, and its lens. */
const KINDS = {
  class: { select: 'class.', lens: 'structure' },
  action: { select: 'function.', lens: 'behavior' },
  policy: { select: 'policy.', lens: 'rules' },
  view: { select: 'view.', lens: 'views' },
} as const satisfies Record<string, { select: string; lens: StudioLens }>

export type StudioLinkKind = keyof typeof KINDS
export const STUDIO_LINK_KINDS = Object.keys(KINDS) as StudioLinkKind[]

const isKind = (value: string | undefined): value is StudioLinkKind =>
  value !== undefined && Object.hasOwn(KINDS, value)

/** A name a link carries: printable, no slash, no space. */
const NAME = /^[^\s/?#\u0000-\u001f\u007f]+$/u

/** A path segment, `@` kept as written: `/domain/@kernel` reads better than `%40kernel`. */
export const addressSegment = (value: string): string =>
  encodeURIComponent(value).replace(/%40/g, '@')

/** The path and query of a Domain's Schema: `/domain/<domain>?lens=<lens>&select=<ref>`. */
export function domainAddressPath(domain: string, lens?: string, select?: string): string {
  const params = new URLSearchParams()
  if (lens) params.set('lens', lens)
  if (select) params.set('select', select)
  const query = params.toString()
  return `/domain/${addressSegment(domain)}${query ? `?${query}` : ''}`
}

/**
 * The Studio path and query a place names (above), or why it names none. A path is taken as
 * written when it is one: no host, no space.
 */
export function studioLinkPath(place: string): { path: string } | { error: string } {
  if (place.startsWith('/'))
    return place.startsWith('//') || /\s/u.test(place)
      ? { error: `${place} is not a Studio path` }
      : { path: place }
  if (place === 'project') return { path: '/project' }
  const [domain, ...rest] = place.split('/')
  if (domain === undefined || !NAME.test(domain))
    return { error: `“${place}” names no Domain: write <domain>[/<lens>][/<kind>/<name>]` }
  const lens = isStudioLens(rest[0]) ? rest.shift() : undefined
  if (rest.length === 0) return { path: domainAddressPath(domain, lens) }
  const [kind, name, ...more] = rest
  if (!isKind(kind))
    return {
      error: `“${kind}” in ${place} is neither a lens (${STUDIO_LENSES.join(', ')}) nor a kind (${STUDIO_LINK_KINDS.join(', ')})`,
    }
  if (name === undefined || !NAME.test(name) || more.length > 0)
    return { error: `${place} names no ${kind}: write ${domain}/${kind}/<name>` }
  const { select, lens: own } = KINDS[kind]
  return { path: domainAddressPath(domain, lens ?? own, `${select}${name}`) }
}
