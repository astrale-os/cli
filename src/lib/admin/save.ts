import { AstraleError } from '../../errors'
import { readConfig, writeConfig } from '../config'
import { resolveInstance, type ResolvedInstance } from '../instance/bookmarks'
import { validateUrl } from '../validation'
import { AdminTargetConfigSchema, DEFAULT_ADMIN_TARGET_NAME } from './target'

/**
 * Save the Admin every later command uses. What a person can get wrong is refused here with its own
 * error, so the schema only ever sees a target it accepts: its own refusal is no message for anyone.
 */

/** Save a bookmark by its name alone: its URL, trust and Domain issuer stay the bookmark's. */
export async function saveAdminBookmark(bookmark: string): Promise<ResolvedInstance> {
  const resolved = await resolveInstance(bookmark)
  if (resolved.domainIssuer === undefined) {
    throw new AstraleError(
      'ADMIN_DOMAIN_ISSUER_MISSING',
      `Admin bookmark "${resolved.name}" has no Domain issuer.`,
      'Re-bookmark it with --domain-issuer <url>.',
    )
  }
  validateUrl(resolved.domainIssuer)
  await save({ instance: resolved.name })
  return resolved
}

/** Save a direct URL with its issuers; the Kernel issuer is the URL unless given. */
export async function saveAdminUrl(target: {
  url: string
  domainIssuer: string
  kernelIssuer?: string
  name?: string
}): Promise<{ name: string; url: string }> {
  const { url, domainIssuer, kernelIssuer = url, name = DEFAULT_ADMIN_TARGET_NAME } = target
  for (const address of [url, kernelIssuer, domainIssuer]) validateUrl(address)
  if (name === '') throw new AstraleError('INVALID_NAME', 'The Admin target name is empty.')
  await save({ name, url, kernelIssuer, domainIssuer })
  return { name, url }
}

async function save(admin: unknown): Promise<void> {
  await writeConfig({ ...(await readConfig()), admin: AdminTargetConfigSchema.parse(admin) })
}
