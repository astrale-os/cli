import type { InstanceInfo } from '../../admin/instance'
import type { CommandDefinition } from '../../program/index'

import { nameOfInstance } from '../../admin/instance'
import { lookupManagedInstance } from '../../connection/session'
import { AstraleError } from '../../errors'
import { getDefault, setDefault } from '../../identity/index'
import { listOwnedInstancesWithIdentity } from '../../lib/admin/instances'
import { ADMIN_TARGET_OPTIONS } from '../../lib/admin/target'
import { fetchWithCaFile } from '../../lib/ca-fetch'
import { domainOf, parseInstanceAddress, warnInstanceSlug } from '../../lib/instance/address'
import {
  bookmarkKeyAtUrl,
  findBookmarkTrustConflicts,
  getActive,
  isSlugOfBookmark,
  normalizeInstanceKernelUrl,
  readInstances,
  resolveInstance,
  isManagedRoute,
  resolveInstanceKey,
  setActive,
  upsertManagedBookmark,
  type ResolvedInstance,
} from '../../lib/instance/bookmarks'
import {
  collectInstanceCandidates,
  describeInstanceCandidate,
  type InstanceCandidate,
} from '../../lib/instance/candidates'
import { checkIssuerReachability, fetchKernelBehind } from '../../lib/meta'
import { canPrompt, type PromptGate } from '../../lib/terminal/interactive'
import { log, withSpinner } from '../../lib/terminal/log'
import { isMachine } from '../../lib/terminal/output'
import { confirmDefaultYes, promptSelect } from '../../lib/terminal/prompt'
import { validateSlug } from '../../lib/validation'

type UseOpts = {
  admin?: string
  adminUrl?: string
  url?: string
  timeout?: string
  as?: string
  creds?: string
  debug?: boolean
  ci?: boolean
  adoptDefault?: boolean
  skipJwksCheck?: boolean
}

async function useInstance(name?: string, opts: UseOpts = {}): Promise<void> {
  if (!name) {
    const active = await getActive()
    console.log(`${active.name} (${active.url})`)
    return
  }

  const spin = !isMachine(opts)
  const resolved = await withSpinner(`Resolving instance ${name}`, spin, () =>
    resolveUseTarget(name, opts),
  )

  if (!opts.skipJwksCheck) {
    await withSpinner(`Checking ${resolved.name} is reachable`, spin, () => probeBookmark(resolved))
  }

  await setActive(resolved.name)
  log.success(`Active instance: ${resolved.name} (${resolved.url})`)

  // §7.1 identity-adoption prompt (DX). Orthogonality preserved — we
  // only switch on explicit user consent (or --adopt-default in CI).
  const store = await readInstances()
  const key = resolveInstanceKey(store, resolved.name)
  const identityCandidate =
    resolved.defaultIdentity ?? (key ? store.instances[key]?.defaultIdentity : undefined)
  if (!identityCandidate) return
  const active = await getDefault().catch(() => null)
  if (active?.name === identityCandidate) return

  if (!canPrompt(opts)) {
    if (opts.adoptDefault) {
      await setDefault(identityCandidate)
      log.success(`Identity switched to "${identityCandidate}" (--adopt-default)`)
    } else {
      log.dim(
        `  (instance default identity "${identityCandidate}" — keep active ${active?.name ?? 'none'})`,
      )
    }
    return
  }

  const msg = `Instance "${resolved.name}" has default identity "${identityCandidate}". Active: "${active?.name ?? 'none'}". Switch identity too?`
  if (await confirmDefaultYes(msg)) {
    await setDefault(identityCandidate)
    log.success(`Identity switched to "${identityCandidate}"`)
  } else {
    log.dim('  kept active identity (orthogonal)')
  }
}

/** Probe with the exact TLS trust configuration stored on this bookmark. */
export async function probeBookmark(
  resolved: ResolvedInstance,
  dependencies: Partial<BookmarkProbeDependencies> = {},
): Promise<void> {
  const probe = { ...defaultBookmarkProbeDependencies, ...dependencies }
  const store = await probe.readInstances()
  const conflicts = findBookmarkTrustConflicts(store, resolved.name, resolved.url, resolved.caFile)
  try {
    await probe.checkIssuerReachability(
      resolved.url,
      resolved.issuer,
      resolved.caFile ? probe.fetchWithCaFile(resolved.caFile) : undefined,
    )
  } catch (cause) {
    const original = cause instanceof AstraleError ? cause.hint : undefined
    const trust = resolved.caFile
      ? `Bookmark "${resolved.name}" trusts CA ${resolved.caFile}.`
      : `Bookmark "${resolved.name}" uses the system trust store.`
    const collision =
      conflicts.length === 0
        ? ''
        : ` The same URL is bookmarked with different TLS trust as ${conflicts
            .map((conflict) =>
              conflict.caFile
                ? `"${conflict.name}" (CA ${conflict.caFile})`
                : `"${conflict.name}" (system trust)`,
            )
            .join(', ')}.`
    throw new AstraleError(
      cause instanceof AstraleError ? cause.code : 'ISSUER_UNREACHABLE',
      `Issuer/JWKS probe failed for bookmark "${resolved.name}" at ${resolved.url}.`,
      `${trust}${collision}${original ? ` ${original}` : ''} Inspect with \`astrale instance list --bookmarked --json\`.`,
    )
  }
}

interface BookmarkProbeDependencies {
  readonly readInstances: typeof readInstances
  readonly checkIssuerReachability: typeof checkIssuerReachability
  readonly fetchWithCaFile: typeof fetchWithCaFile
}

const defaultBookmarkProbeDependencies: BookmarkProbeDependencies = Object.freeze({
  readInstances,
  checkIssuerReachability,
  fetchWithCaFile,
})

async function resolveUseTarget(name: string, opts: UseOpts): Promise<ResolvedInstance> {
  const address = parseInstanceAddress(name)
  if (address !== undefined) return resolveUseAddress(name, address, opts)
  const [store, managed] = await Promise.all([readInstances(), fetchManagedInstances(name, opts)])
  const candidates = collectInstanceCandidates(name, store, managed.instances)

  if (candidates.length === 0) {
    throw new AstraleError(
      'INSTANCE_NOT_FOUND',
      `Instance "${name}" is not bookmarked and not admin-managed.\n` +
        `  Bookmark: astrale instance bookmark ${name} --url <url>\n` +
        `  Or check: astrale instance list`,
    )
  }

  const chosen =
    candidates.length === 1 ? candidates[0] : await pickCandidate(name, candidates, opts)
  if (!chosen) throw ambiguousError(name, candidates)

  if (chosen.source === 'bookmark') {
    if (isSlugOfBookmark(store, chosen.key, name)) warnInstanceSlug(name, chosen.url)
    return await resolveInstance(chosen.key)
  }

  if (chosen.info.slug === name) warnInstanceSlug(name, chosen.url)
  return await bookmarkManaged(chosen.info, managed.identity)
}

async function bookmarkManaged(info: InstanceInfo, identity?: string): Promise<ResolvedInstance> {
  assertManagedReady(info)
  const { key, repointedFrom } = await upsertManagedBookmark({
    slug: info.slug,
    url: info.url,
    ...(info.organizationId ? { organizationId: info.organizationId } : {}),
    ...(identity ? { defaultIdentity: identity } : {}),
  })
  if (repointedFrom) log.warn(`Bookmark "${key}" repointed: ${repointedFrom} → ${info.url}`)
  return await resolveInstance(key)
}

/**
 * The instance at a full domain, permanent or alias: its bookmark, else the one Admin shows the
 * caller, else the one of the caller's directory, which needs no Admin account.
 */
async function resolveUseAddress(
  name: string,
  address: string,
  opts: UseOpts,
): Promise<ResolvedInstance> {
  const store = await readInstances()
  const asked = normalizeInstanceKernelUrl(address)
  const own = store.instances[name]
  const direct =
    own?.url !== undefined && !isManagedRoute(address) ? name : bookmarkKeyAtUrl(store, asked)
  if (direct !== undefined) return await resolveInstance(direct)
  const kernel = normalizeInstanceKernelUrl((await fetchKernelBehind(asked)) ?? asked)
  const behind = bookmarkKeyAtUrl(store, kernel)
  if (behind !== undefined) return await resolveInstance(behind)

  const managed = await listOwnedInstancesWithIdentity(opts).catch(() => undefined)
  const info = managed?.instances.find(
    ({ url }) => url !== '' && normalizeInstanceKernelUrl(url) === kernel,
  )
  if (info !== undefined) return bookmarkManaged(info, managed?.identity)

  const listed = await lookupManagedInstance(domainOf(kernel), opts).catch(() => undefined)
  if (listed === undefined) {
    throw new AstraleError(
      'INSTANCE_NOT_FOUND',
      `None of your instances answers at "${name}".`,
      `Check: astrale instance list. To bookmark any Kernel: astrale instance bookmark <name> --url ${asked}`,
    )
  }
  const { key } = await upsertManagedBookmark(listed)
  return await resolveInstance(key)
}

/**
 * All admin-managed instances (collectInstanceCandidates filters by name).
 * Best-effort: an unreachable or unauthenticated admin kernel degrades to
 * bookmark-only resolution.
 */
async function fetchManagedInstances(
  name: string,
  opts: UseOpts,
): Promise<{ readonly instances: InstanceInfo[]; readonly identity?: string }> {
  try {
    validateSlug(name)
  } catch {
    return { instances: [] }
  }
  try {
    return await listOwnedInstancesWithIdentity(opts)
  } catch {
    return { instances: [] }
  }
}

function assertManagedReady(info: InstanceInfo): void {
  if (info.state === 'ready') return
  const detail = info.phase && info.phase !== info.state ? ` (${info.phase})` : ''
  throw new AstraleError(
    'INSTANCE_NOT_READY',
    `Instance "${nameOfInstance(info)}" is ${info.state}${detail}; it cannot be selected yet.`,
    info.error ?? `Run: astrale instance status ${nameOfInstance(info)}`,
  )
}

/** Returns undefined when the terminal cannot be asked — the caller then errors out. */
async function pickCandidate(
  name: string,
  candidates: InstanceCandidate[],
  gate: PromptGate,
): Promise<InstanceCandidate | undefined> {
  return promptSelect(
    `Multiple instances match "${name}":`,
    candidates.map((candidate) => ({
      name: describeInstanceCandidate(candidate),
      value: candidate,
    })),
    gate,
  )
}

function ambiguousError(name: string, candidates: InstanceCandidate[]): AstraleError {
  const lines = candidates.map((candidate) => `  - ${describeInstanceCandidate(candidate)}`)
  return new AstraleError(
    'INSTANCE_AMBIGUOUS',
    `Multiple instances match "${name}":\n${lines.join('\n')}`,
    'Run interactively to pick one, or `astrale instance forget <name>` to drop the stale bookmark.',
  )
}

export default {
  name: 'use',
  description: 'Set the active kernel instance (no args: show current)',
  afterHelpText: `
Behavior:
  The active instance lives in ~/.astrale/instances.json (a
  process-global file). Concurrent instance:prepare or parallel test
  runs can rewrite it under you — in scripted/parallel flows pass
  -i <domain> on every command instead of relying on \`use\`.

Examples:
  $ astrale instance use acme.on.astrale.cloud
  $ astrale instance use acme.eu.astrale.ai --adopt-default
`,
  arguments: [{ name: 'name', description: 'Instance domain or bookmark', required: false }],
  options: [
    ...ADMIN_TARGET_OPTIONS,
    {
      flags: '--adopt-default',
      description: 'Adopt instance default identity without prompt',
    },
    { flags: '--skip-jwks-check', description: 'Skip the OIDC discovery + JWKS liveness probe' },
  ],
  action: async (name: string | undefined, opts: UseOpts) => {
    await useInstance(name, opts)
  },
} satisfies CommandDefinition
