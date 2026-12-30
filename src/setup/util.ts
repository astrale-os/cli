import { newInstanceAlias } from '../lib/instance/address'
import { validateUrl } from '../lib/validation'

/**
 * The clickable GUI origin for an instance — its kernel URL stripped of the
 * `/api` path bookmarks carry (`https://app.eu.astrale.ai/api` →
 * `https://app.eu.astrale.ai`). This is the URL we put in front of the user.
 */
export function guiOrigin(kernelUrl: string): string {
  try {
    return new URL(kernelUrl).origin
  } catch {
    return kernelUrl
  }
}

/** inquirer `validate`: true when a new instance can take this domain, else the human message. */
export function newDomainError(value: string): true | string {
  try {
    newInstanceAlias(value)
    return true
  } catch (e) {
    return e instanceof Error ? e.message : 'Invalid domain'
  }
}

/** inquirer `validate`: true when the value is an http(s) URL, else the message. */
export function urlError(value: string): true | string {
  try {
    validateUrl(value)
    return true
  } catch (e) {
    return e instanceof Error ? e.message : 'Invalid URL'
  }
}
