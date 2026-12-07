/**
 * How a constant is named: its selection id and comment anchor (`constant.<slug>`), and the path a
 * rule or a dataset names a Core Node by (`<origin>:core.<slug>`). Apart from the constants'
 * reading (`./constants`), so what only names one reads none.
 */

/** The selection prefix of a constant: `constant.<slug>`. */
export const CONSTANT_PREFIX = 'constant.'

/** A constant's selection id and comment anchor. */
export const constantId = (slug: string) => `${CONSTANT_PREFIX}${slug}`

/** The slug a constant's selection id names, if it names one. */
export function slugOfConstantId(id: string): string | undefined {
  return id.startsWith(CONSTANT_PREFIX) ? id.slice(CONSTANT_PREFIX.length) : undefined
}

/**
 * A Core Node's path (`<origin>:core.<slug>`, as a rule or a dataset's references name one), read
 * as one of the Domain's constants: its origin and slug, and its selection id when it is the
 * Domain's own. None for a path that names no Core Node.
 */
export function constantOfPath(
  path: string,
  domain: string,
): { origin: string; slug: string; id?: string } | undefined {
  const at = path.indexOf(':core.')
  if (at <= 0) return undefined
  const origin = path.slice(0, at)
  const slug = path.slice(at + ':core.'.length)
  if (slug === '') return undefined
  return { origin, slug, ...(origin === domain ? { id: constantId(slug) } : {}) }
}
