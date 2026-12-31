/**
 * How people designate an instance: by its full domain, permanent (`space.eu.astrale.ai`,
 * `endorse-clever-valid-regret.astrale.cloud`) or an alias (`acme.on.astrale.cloud`,
 * `app.example.com`). A slug is refused, with the domain to use instead.
 */
import { AstraleError } from '../../errors'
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

/** The first label of the alias a new instance asks for: `acme` for `acme.on.astrale.cloud`. */
export function newInstanceAlias(identifier: string): string {
  const address = parseInstanceAddress(identifier)
  const suffix = `.${ALIAS_DOMAIN}`
  if (address === undefined) {
    // A name that could not be a label is refused as one; a good one is missing its domain only.
    validateSlug(identifier)
    throw new AstraleError(
      'INSTANCE_DOMAIN_REQUIRED',
      `A new instance is named by its full domain, not by "${identifier}".`,
      `Use ${identifier}${suffix}.`,
    )
  }
  const domain = domainOf(address)
  const label = domain.endsWith(suffix) ? domain.slice(0, -suffix.length) : domain
  if (label === domain || label.includes('.')) {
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

/** The refusal of a slug that designates the instance at `url`, which says the domain to use. */
export function instanceDomainRequired(slug: string, url: string): AstraleError {
  const domain = domainOf(url)
  return new AstraleError(
    'INSTANCE_DOMAIN_REQUIRED',
    `An instance is named by its full domain, not by "${slug}".`,
    `Use ${domain}. If a Domain project's scripts passed "${slug}", run \`astrale update\` in the project.`,
  )
}
