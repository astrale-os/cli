import chalk from 'chalk'

import type { InstanceInfo } from '../../admin/instance'
import type { SetupContext, SetupStep } from '../types'

import { nameOfInstance } from '../../admin/instance'
import { AstraleError } from '../../errors'
import { listOwnedInstancesWithIdentity } from '../../lib/admin/instances'
import { ALIAS_DOMAIN, domainOf } from '../../lib/instance/address'
import {
  normalizeInstanceKernelUrl,
  setActive,
  upsertManagedBookmark,
} from '../../lib/instance/bookmarks'
import { provisionInstance, type ProvisionResult } from '../../lib/instance/provision'
import { readLocalStatus } from '../../lib/local-status'
import { log, withSpinner } from '../../lib/terminal/log'
import { renderInstanceHero } from '../../lib/terminal/panel'
import { confirmDefaultYes, promptSelect, promptText } from '../../lib/terminal/prompt'
import { guiOrigin, newDomainError } from '../util'

export type InstanceSetupDependencies = {
  fetchOwned: (ctx: SetupContext) => Promise<{
    readonly instances: InstanceInfo[]
    readonly identity?: string
  }>
  adopt: (info: InstanceInfo, identity?: string) => Promise<void>
  selectReady: (instances: InstanceInfo[]) => Promise<InstanceInfo | null>
  confirmCreate: () => Promise<boolean>
  promptSlug: () => Promise<string | undefined>
  provision: (slug: string) => Promise<ProvisionResult>
}

type OwnedInstanceAdoptionDependencies = {
  upsert: typeof upsertManagedBookmark
  activate: (slug: string) => Promise<unknown>
}

/** Print the click-inviting hero for a freshly-active instance. */
function hero(slug: string, kernelUrl: string): void {
  console.log('')
  console.log(renderInstanceHero(slug, guiOrigin(kernelUrl)))
  console.log('')
}

export async function adoptOwnedInstance(
  info: InstanceInfo,
  defaultIdentity?: string,
  deps: OwnedInstanceAdoptionDependencies = {
    upsert: upsertManagedBookmark,
    activate: setActive,
  },
): Promise<void> {
  const { key, repointedFrom } = await deps.upsert({
    slug: info.slug,
    url: info.url,
    ...(info.organizationId ? { organizationId: info.organizationId } : {}),
    ...(defaultIdentity ? { defaultIdentity } : {}),
  })
  await deps.activate(key)
  if (repointedFrom) {
    log.warn(
      `Bookmark "${key}" repointed: ${repointedFrom} → ${normalizeInstanceKernelUrl(info.url)}`,
    )
  }
  log.success(`Active instance: ${key}`)
  hero(key, info.url)
}

function defaultDependencies(ctx: SetupContext): InstanceSetupDependencies {
  return {
    fetchOwned: (setupCtx) =>
      withSpinner('Checking for existing instances', !setupCtx.machine, () =>
        listOwnedInstancesWithIdentity(setupCtx.opts),
      ),
    adopt: adoptOwnedInstance,
    selectReady: async (instances) =>
      (await promptSelect(
        'No active instance. Pick one:',
        instances.map((info) => ({
          name: `${nameOfInstance(info)}  ${chalk.dim(info.slug)}`,
          value: info,
        })),
      )) ?? null,
    confirmCreate: () => confirmDefaultYes('No instances yet. Provision your first one now?'),
    promptSlug: () =>
      ctx.slug
        ? Promise.resolve(ctx.slug)
        : promptText(`Pick a domain for your instance (acme.${ALIAS_DOMAIN})`, {
            validate: newDomainError,
          }),
    provision: (slug) => provisionInstance(slug, ctx.opts),
  }
}

/**
 * Reconcile owner-scoped admin instances when no local active bookmark exists.
 * A failed ownership lookup is never treated as an empty account: setup stops
 * before creation so a transient auth/network failure cannot create a duplicate.
 */
export async function ensureOwnedInstance(
  ctx: SetupContext,
  deps: InstanceSetupDependencies = defaultDependencies(ctx),
): Promise<'fixed' | 'skipped'> {
  let inventory: Awaited<ReturnType<InstanceSetupDependencies['fetchOwned']>>
  try {
    inventory = await deps.fetchOwned(ctx)
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause)
    throw new AstraleError(
      'INSTANCE_DISCOVERY_FAILED',
      `Could not check your Astrale instances: ${detail}`,
      'No instance was created. Check `astrale admin status`, then rerun `astrale setup`.',
    )
  }

  const owned = inventory.instances

  const ready = owned.filter((info) => info.state === 'ready')
  if (ready.length === 1) {
    await deps.adopt(ready[0]!, inventory.identity)
    return 'fixed'
  }

  if (ready.length > 1) {
    const choice = await deps.selectReady(ready)
    if (choice === null) {
      log.dim('  Skipped — no active instance set.')
      return 'skipped'
    }
    await deps.adopt(choice, inventory.identity)
    return 'fixed'
  }

  if (owned.length > 0) {
    reportNotReady(owned)
    return 'skipped'
  }

  if (!(await deps.confirmCreate())) {
    log.dim('  Skipped — create one later: astrale instance create <name>.on.astrale.cloud')
    return 'skipped'
  }

  const slug = await deps.promptSlug()
  if (!slug) {
    log.dim('  Skipped — no domain given.')
    return 'skipped'
  }

  const { created, bookmark, access } = await deps.provision(slug)
  if (created.state !== 'ready') {
    reportNotReady([created])
    return 'skipped'
  }
  if (bookmark?.status === 'pending') {
    throw new AstraleError(bookmark.code, bookmark.message, bookmark.hint)
  }
  if (access?.status !== 'completed') {
    log.warn(
      `Instance "${slug}" exists, but owner access is pending. Rerun instance create with the same Admin target options and the creator's WorkOS identity (--as, not --creds).`,
    )
    return 'skipped'
  }
  hero(domainOf(created.url), created.url)
  return 'fixed'
}

function reportNotReady(instances: InstanceInfo[]): void {
  log.warn(
    `${instances.length === 1 ? 'Your instance is' : 'Your instances are'} not ready; setup will not create another.`,
  )
  for (const info of instances) {
    const phase = info.phase && info.phase !== info.state ? ` (${info.phase})` : ''
    log.dim(
      `  ${nameOfInstance(info)}: ${info.state}${phase} · astrale instance status ${nameOfInstance(info)}`,
    )
    if (info.error) log.dim(`    ${info.error}`)
  }
  if (instances.some((info) => info.state === 'failed')) {
    log.dim(
      '  Inspect the failure, then deliberately delete/recreate it with `astrale instance` commands.',
    )
  } else {
    log.dim('  Wait for provisioning to finish, then rerun `astrale setup`.')
  }
}

/**
 * Step 3 — an active instance, the heart of the flow. If the user already has
 * owned instances, adopt the sole ready one or ask among several; only a
 * confirmed empty owner list may fall through to first-instance provisioning.
 */
export const instanceStep: SetupStep = {
  id: 'instance',
  title: 'Active instance',
  group: 'connect',

  async detect(ctx: SetupContext) {
    const { instance } = await readLocalStatus()
    if (instance) {
      return { state: 'satisfied', summary: `${instance.active} (${guiOrigin(instance.url)})` }
    }
    return {
      state: 'gap',
      summary: 'No active instance',
      fixHint: `astrale instance create ${ctx.slug ?? `<name>.${ALIAS_DOMAIN}`}`,
    }
  },

  async ensure(ctx: SetupContext) {
    const { instance } = await readLocalStatus()
    if (instance) {
      log.success(`Active instance: ${instance.active} (${guiOrigin(instance.url)})`)
      return 'unchanged'
    }

    return ensureOwnedInstance(ctx)
  },
}
