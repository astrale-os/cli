/**
 * How people designate an instance: by its full domain, permanent (`space.eu.astrale.ai`,
 * `endorse-clever-valid-regret.astrale.cloud`) or an alias (`acme.on.astrale.cloud`,
 * `app.example.com`). A slug still works for now, with a warning that names the domain.
 */
import { AstraleError } from '../../errors'
import { log } from '../terminal/log'
import { validateSlug } from '../validation'

/** The domain under which a new instance takes the alias its creator chose. */
export const ALIAS_DOMAIN = 'on.astrale.cloud'

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
/** Two labels or more; the last one is no number, so neither `1.2` nor an IP address is a domain. */
const DOMAIN = new RegExp(`^(?:${LABEL}\\.)+(?=[a-z0-9-]*[a-z])${LABEL}$`, 'u')

/**
 * The URL a full domain names, with or without its scheme, or undefined when `identifier` is a
 * plain name.
 */
export function parseInstanceAddress(identifier: string): string | undefined {
  const wanted = identifier.trim()
  if (/^https?:\/\//iu.test(wanted)) return URL.canParse(wanted) ? wanted : undefined
  const domain = wanted.toLowerCase()
  return domain.length <= 253 && DOMAIN.test(domain) ? `https://${domain}` : undefined
}

/**
 * The first label of the alias a new instance asks for: `acme` for `acme.on.astrale.cloud`. A bare
 * `acme` asks for the same alias.
 */
export function newInstanceAlias(identifier: string): string {
  const address = parseInstanceAddress(identifier)
  const domain = address === undefined ? identifier : domainOf(address)
  const suffix = `.${ALIAS_DOMAIN}`
  const label = domain.endsWith(suffix) ? domain.slice(0, -suffix.length) : domain
  if (label.includes('.')) {
    throw new AstraleError(
      'INVALID_INSTANCE_DOMAIN',
      `A new instance cannot take the domain "${domain}".`,
      `Pick a name under ${ALIAS_DOMAIN}, such as acme${suffix}. Other domains are added in the Console once the instance exists.`,
    )
  }
  validateSlug(label)
  return label
}

/** The domain of an instance's URL, as `-i` takes it. */
export function domainOf(url: string): string {
  return URL.parse(url)?.host ?? url
}

/** Whether two URLs lead to the same host. */
export function sameHost(left: string, right: string): boolean {
  const host = URL.parse(left)?.host
  return host !== undefined && host === URL.parse(right)?.host
}

const warned = new Set<string>()

/** Say once per command that a slug designated an instance, and which domain to use instead. */
export function warnInstanceSlug(slug: string, url: string): void {
  if (warned.has(slug)) return
  warned.add(slug)
  log.warn(
    `Naming an instance by its slug ("${slug}") will stop working. Use its domain: ${domainOf(url)}`,
  )
}
