import type { CommandDefinition } from '../../program/index'

import { fetchWithCaFile } from '../../lib/ca-fetch'
import {
  findBookmarkTrustConflicts,
  normalizeInstanceKernelUrl,
  readInstances,
  setActive,
  upsertInstance,
} from '../../lib/instance/bookmarks'
import { checkIssuerReachability, fetchKernelBehind } from '../../lib/meta'
import { log, withSpinner } from '../../lib/terminal/log'
import { isMachine } from '../../lib/terminal/output'
import { validateName, validateUrl } from '../../lib/validation'

export default {
  name: 'bookmark',
  description: 'Register a reference to an existing remote instance',
  arguments: [{ name: 'name', description: 'Bookmark name (free, required)', required: true }],
  options: [
    { flags: '--url <url>', description: 'URL of the remote instance', required: true },
    { flags: '--issuer <url>', description: 'Kernel issuer/audience if different from URL' },
    {
      flags: '--domain-issuer <url>',
      description: 'Product Domain issuer for standard token exchange',
    },
    { flags: '--ca <path>', description: 'CA certificate file to trust for this bookmark' },
    {
      flags: '--as <identity>',
      identity: true,
      description: 'Default identity for this bookmark',
    },
    { flags: '--use', description: 'Set as active instance after bookmarking' },
    { flags: '--skip-probe', description: 'Skip the OIDC + JWKS liveness probe (still recorded)' },
  ],
  action: async (
    name: string,
    opts: {
      url: string
      issuer?: string
      domainIssuer?: string
      ca?: string
      as?: string
      use?: boolean
      skipProbe?: boolean
    },
  ) => {
    validateName(name, 'Instance')
    const asked = normalizeInstanceKernelUrl(opts.url)
    validateUrl(asked)
    const store = await readInstances()
    const expectedIssuer = opts.issuer
      ? normalizeInstanceKernelUrl(opts.issuer)
      : store.instances[name]?.issuer
    const effectiveCa = opts.ca ?? store.instances[name]?.caFile
    // The CA is read only to probe: --skip-probe records one this machine cannot read yet.
    const fetchImpl = effectiveCa && !opts.skipProbe ? fetchWithCaFile(effectiveCa) : undefined
    // A chosen name or a customer's domain may change: the bookmark keeps the Kernel's own address.
    const behind =
      opts.issuer || opts.skipProbe ? undefined : await fetchKernelBehind(asked, fetchImpl)
    const url = behind ?? asked
    const trustConflicts = findBookmarkTrustConflicts(store, name, url, effectiveCa)
    if (trustConflicts.length > 0) {
      log.warn(
        `TLS trust differs for the same Kernel URL ${url}: ` +
          `"${name}" uses ${describeCa(effectiveCa)}, while ${trustConflicts
            .map((conflict) => `"${conflict.name}" uses ${describeCa(conflict.caFile)}`)
            .join(', ')}. Remove or update stale bookmarks to avoid certificate surprises.`,
      )
    }

    if (!opts.skipProbe) {
      try {
        const { issuer, keys } = await withSpinner(`Probing ${name}`, !isMachine(), () =>
          checkIssuerReachability(url, expectedIssuer, fetchImpl),
        )
        log.dim(`  iss=${issuer} keys=${keys.length}`)
      } catch (error) {
        log.dim('  (re-run with --skip-probe to bookmark anyway.)')
        throw error
      }
    }

    const { entry, created } = await upsertInstance(name, {
      url,
      issuer: expectedIssuer,
      domainIssuer: opts.domainIssuer,
      caFile: opts.ca,
      name,
      kind: 'bookmark',
      mode: 'remote',
      defaultIdentity: opts.as,
    })
    log.success(`${created ? 'Bookmarked' : 'Updated bookmark'} "${name}" → ${entry.url}`)
    if (opts.as) log.dim(`  default identity: ${opts.as}`)
    if (opts.use) {
      await setActive(name)
      log.success(`Active instance: ${name}`)
    }
  },
} satisfies CommandDefinition

function describeCa(caFile: string | null | undefined): string {
  return caFile ? `CA ${caFile}` : 'the system trust store'
}
