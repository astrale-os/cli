import { Path } from '@astrale-os/sdk/graph/path'

import { AstraleError } from '../errors'

/** The Domain that serves `gitUploadPack` and `gitReceivePack` when the path does not name one. */
export const DEFAULT_REPOSITORY_ORIGIN = 'repositories.astrale.app'

/** The name of that Domain before it moved: instances not migrated yet, and earlier clones, use it. */
export const FORMER_REPOSITORY_ORIGIN = 'repositories.astrale.ai'

/** The edge slug of the repository holding an instance's Domains. */
export const DOMAINS_REPOSITORY_SLUG = 'domains'

/** The transport prefix git reads before `::` to start `git-remote-astrale`. */
export const GIT_TRANSPORT = 'astrale::'

/** One Git URL `astrale::https://<instance>/<path>`, split into what the helper needs. */
export interface AstraleGitUrl {
  /** The instance as the browser shows it: `https://<instance>`, no path, no trailing slash. */
  readonly instanceUrl: string
  /** The Kernel path of the repository node, such as `/:repositories.astrale.app~"…"(domains)`. */
  readonly path: string
  /** The Domain whose `gitUploadPack` and `gitReceivePack` Functions serve the repository. */
  readonly origin: string
}

function invalidUrl(url: string, why: string): AstraleError {
  return new AstraleError(
    'GIT_URL_INVALID',
    `"${url}" is not an Astrale Git URL: ${why}.`,
    'Use astrale::https://<instance>/<repository path>, for example astrale::https://marc.eu.astrale.ai/:repositories.astrale.app~"repositories.astrale.app:class.repository"(domains)',
  )
}

/**
 * Parse the URL git hands `git-remote-astrale` (the part after `astrale::`, the prefix tolerated):
 * `https://<instance>/<Kernel path>`. The path keeps its quotes and parentheses as written; a
 * percent-encoded path is decoded first. A URL with user information, a query or a fragment is
 * refused, so a credential never rides in a remote URL.
 */
export function parseGitUrl(input: string): AstraleGitUrl {
  const url = input.startsWith(GIT_TRANSPORT) ? input.slice(GIT_TRANSPORT.length) : input
  const scheme = /^(https?):\/\//iu.exec(url)
  if (scheme === null) throw invalidUrl(input, 'it must start with https://')
  const rest = url.slice(scheme[0].length)
  const slash = rest.indexOf('/')
  const authority = slash === -1 ? rest : rest.slice(0, slash)
  if (authority === '') throw invalidUrl(input, 'it names no instance')
  if (authority.includes('@')) throw invalidUrl(input, 'it must not hold a user name or a token')
  if (/[?#]/u.test(authority)) throw invalidUrl(input, 'it must not hold a query or a fragment')
  let path = slash === -1 ? '' : rest.slice(slash)
  if (path.includes('%')) {
    try {
      path = decodeURIComponent(path)
    } catch {
      throw invalidUrl(input, 'its path is not valid percent-encoding')
    }
  }
  path = path.replace(/\/+$/u, '')
  if (path === '') throw invalidUrl(input, 'it names no repository after the instance')
  // A Kernel path starts with `/:` (a Domain) or `@` (a node id) after the instance's `/`.
  if (path.startsWith('/@')) path = path.slice(1)
  let parsed: Path
  try {
    parsed = Path.parse(path)
  } catch (error) {
    throw invalidUrl(
      input,
      `its path is not a Kernel path (${error instanceof Error ? error.message : String(error)})`,
    )
  }
  const last = parsed.ast.steps.at(-1)
  if (last !== undefined && last.kind !== 'traverse') {
    throw invalidUrl(input, 'its path must end at a repository node, not a callable')
  }
  return Object.freeze({
    instanceUrl: `${scheme[1]!.toLowerCase()}://${authority.toLowerCase()}`,
    path: parsed.raw,
    origin: repositoryOrigin(parsed),
  })
}

/** The Domain of a repository path: its anchor Domain, else its last edge's, else the default. */
function repositoryOrigin(path: Path): string {
  const anchor = path.ast.anchor
  if (anchor.kind === 'domain') return anchor.origin
  for (const step of [...path.ast.steps].reverse()) {
    if (step.kind === 'traverse') {
      const origin = step.class.split(':')[0]
      if (origin !== undefined && origin !== '') return origin
    }
  }
  return DEFAULT_REPOSITORY_ORIGIN
}

/** Whether a repository path is a node id alone, which does not name the Domain serving it. */
export function isNodeId(path: string): boolean {
  return /^@[^~:/]+$/u.test(path)
}

/**
 * The same repository under the other name of the Repositories Domain, which moved to
 * `repositories.astrale.app`: a clone keeps working once its instance moves, and a URL with the new
 * name works on an instance that has not. A node id says nothing of its Domain, so the same id is
 * tried under the other name. A path of another Domain has none.
 */
export function renamedRepository(url: AstraleGitUrl): AstraleGitUrl | undefined {
  const other =
    url.origin === FORMER_REPOSITORY_ORIGIN
      ? DEFAULT_REPOSITORY_ORIGIN
      : url.origin === DEFAULT_REPOSITORY_ORIGIN
        ? FORMER_REPOSITORY_ORIGIN
        : undefined
  if (other === undefined) return undefined
  if (isNodeId(url.path)) return Object.freeze({ ...url, origin: other })
  if (!url.path.startsWith(`/:${url.origin}~`)) return undefined
  return Object.freeze({
    ...url,
    origin: other,
    path: url.path
      .replaceAll(`${url.origin}~`, `${other}~`)
      .replaceAll(`${url.origin}:`, `${other}:`),
  })
}

/** The repository path an instance's Domains live at: the `repository` edge with that slug. */
export function domainsRepositoryPath(
  origin: string = DEFAULT_REPOSITORY_ORIGIN,
  slug: string = DOMAINS_REPOSITORY_SLUG,
): string {
  return `/:${origin}~"${origin}:class.repository"(${slug})`
}

/** The full Git URL of a repository path on an instance. */
export function gitUrl(instanceUrl: string, path: string): string {
  return `${GIT_TRANSPORT}${instanceUrl.replace(/\/+$/u, '')}${path}`
}

/**
 * The instance address the browser shows, from the Kernel URL a bookmark keeps: an instance the
 * Admin router serves (under `astrale.ai` or `astrale.cloud`) has its Kernel under `/api`.
 */
export function instanceRootUrl(kernelUrl: string): string {
  let url: URL
  try {
    url = new URL(kernelUrl)
  } catch {
    return kernelUrl.replace(/\/+$/u, '')
  }
  const path = url.pathname.replace(/\/+$/u, '')
  if (path === '/api' && /\.astrale\.(?:ai|cloud)$/u.test(url.hostname)) return url.origin
  return `${url.origin}${path}`
}
