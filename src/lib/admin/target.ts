import { z } from 'zod'

import type { AstraleConfig } from '../config'
import type { InstanceStore } from '../instance/bookmarks'

import { AstraleError } from '../../errors'
import { readInstances, resolveInstanceKey } from '../instance/bookmarks'
import { isHttpUrl, validateUrl } from '../validation'

export const DEFAULT_ADMIN_TARGET_NAME = 'admin'

/** The hosted Admin of Astrale's single production environment, whatever the release channel. */
export const DEFAULT_ADMIN_TARGET_URL = 'https://admin.eu.astrale.ai/api'
export const DEFAULT_ADMIN_DOMAIN_ISSUER = 'https://admin.astrale.ai'

export const DEFAULT_ADMIN_TARGET_CONFIG = {
  name: DEFAULT_ADMIN_TARGET_NAME,
  url: DEFAULT_ADMIN_TARGET_URL,
  kernelIssuer: DEFAULT_ADMIN_TARGET_URL,
  domainIssuer: DEFAULT_ADMIN_DOMAIN_ISSUER,
} satisfies AdminTargetConfig

const HttpUrlSchema = z.string().refine(isHttpUrl, {
  message: 'expected a valid http:// or https:// URL',
})

export const AdminTargetConfigSchema = z
  .object({
    /** Friendly name / auth registration slug for direct URL admin targets. */
    name: z.string().min(1).optional(),
    /** Direct admin kernel URL. */
    url: HttpUrlSchema.optional(),
    /** Kernel issuer / JWT audience when different from url. */
    kernelIssuer: HttpUrlSchema.optional(),
    /** Exact native Admin Domain issuer used by the standard token exchange. */
    domainIssuer: HttpUrlSchema.optional(),
    /** Bookmark name for the admin kernel. */
    instance: z.string().min(1).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.url && value.instance) {
      ctx.addIssue({
        code: 'custom',
        path: ['instance'],
        message: 'admin target must use either url or instance, not both',
      })
    }
    if (!value.url && !value.instance) {
      ctx.addIssue({
        code: 'custom',
        message: 'admin target requires url or instance',
      })
    }
    if (value.kernelIssuer && !value.url) {
      ctx.addIssue({
        code: 'custom',
        path: ['kernelIssuer'],
        message: 'admin kernel issuer is only valid with a direct url target',
      })
    }
    if (value.domainIssuer && !value.url) {
      ctx.addIssue({
        code: 'custom',
        path: ['domainIssuer'],
        message: 'admin domain issuer is only valid with a direct url target',
      })
    }
  })

type AdminTargetConfig = z.infer<typeof AdminTargetConfigSchema>

export type AdminTargetCommandOpts = {
  fleet?: string
  admin?: string
  adminUrl?: string
  domainIssuer?: string
  instance?: string
  url?: string
}

type AdminTargetSource = 'admin-url' | 'admin' | 'config-instance' | 'config-url' | 'default'

export type ResolvedAdminTarget = {
  name: string
  url: string
  kernelIssuer: string
  domainIssuer: string
  defaultIdentity?: string
  caFile?: string
  source: AdminTargetSource
  configured: boolean
  registrationSlug: string
}

export const ADMIN_TARGET_OPTIONS = [
  {
    flags: '--admin <name>',
    description: 'Admin kernel bookmark to use for this admin operation',
  },
  {
    flags: '--admin-url <url>',
    description: 'Admin kernel URL to use for this admin operation',
  },
  {
    flags: '--domain-issuer <url>',
    description: 'Admin Domain issuer used for token exchange with an explicit URL',
  },
]

export async function resolveAdminTarget(
  opts: AdminTargetCommandOpts,
  config: AstraleConfig,
  store?: InstanceStore,
): Promise<ResolvedAdminTarget> {
  return resolveAdminTargetFromStore(opts, config, store ?? (await readInstances()))
}

export function resolveAdminTargetFromStore(
  opts: AdminTargetCommandOpts,
  config: AstraleConfig,
  store: InstanceStore,
): ResolvedAdminTarget {
  const override = readOverride(opts)
  if (override) {
    if (override.kind === 'instance' && opts.domainIssuer !== undefined) {
      throw new AstraleError('INVALID_FLAG', '--domain-issuer is only valid with --admin-url.')
    }
    return override.kind === 'url'
      ? directTarget({
          url: override.url,
          name: DEFAULT_ADMIN_TARGET_NAME,
          source: override.source,
          configured: false,
          domainIssuer: opts.domainIssuer ?? config.admin.domainIssuer,
        })
      : bookmarkTarget(
          store,
          override.instance,
          override.source,
          false,
          config.admin.domainIssuer ?? DEFAULT_ADMIN_DOMAIN_ISSUER,
        )
  }

  const admin = config.admin
  if (admin.instance) {
    return bookmarkTarget(
      store,
      admin.instance,
      'config-instance',
      true,
      admin.domainIssuer ?? DEFAULT_ADMIN_DOMAIN_ISSUER,
    )
  }

  const isDefaultDirectTarget =
    admin.url === DEFAULT_ADMIN_TARGET_URL &&
    admin.kernelIssuer === DEFAULT_ADMIN_TARGET_URL &&
    (admin.domainIssuer ?? DEFAULT_ADMIN_DOMAIN_ISSUER) === DEFAULT_ADMIN_DOMAIN_ISSUER &&
    admin.name === DEFAULT_ADMIN_TARGET_NAME

  return directTarget({
    url: admin.url ?? DEFAULT_ADMIN_TARGET_URL,
    kernelIssuer: admin.kernelIssuer,
    domainIssuer: admin.domainIssuer ?? DEFAULT_ADMIN_DOMAIN_ISSUER,
    name: admin.name ?? DEFAULT_ADMIN_TARGET_NAME,
    source: isDefaultDirectTarget ? 'default' : 'config-url',
    configured: !isDefaultDirectTarget,
  })
}

function readOverride(opts: AdminTargetCommandOpts):
  | { kind: 'url'; url: string; source: AdminTargetSource }
  | {
      kind: 'instance'
      instance: string
      source: AdminTargetSource
    }
  | null {
  // -i/--instance and --url select the instance a command acts on everywhere else. Reusing them
  // for the Admin kernel sent `domain list -i <instance>` to a non-Admin kernel, so refuse them.
  const instanceSelector = [
    opts.instance === undefined ? null : '-i/--instance',
    opts.url === undefined ? null : '--url',
  ].filter((label): label is string => label !== null)
  if (instanceSelector.length > 0) {
    throw new AstraleError(
      'INVALID_FLAG',
      `${instanceSelector.join(' and ')} ${instanceSelector.length > 1 ? 'select' : 'selects'} an instance, not the Admin kernel.`,
      'Use --admin <bookmark> or --admin-url <url> to choose the Admin kernel for this operation.',
    )
  }

  const selected = [
    opts.adminUrl ? { label: '--admin-url', kind: 'url' as const, value: opts.adminUrl } : null,
    opts.admin ? { label: '--admin', kind: 'instance' as const, value: opts.admin } : null,
  ].filter((entry): entry is NonNullable<typeof entry> => entry !== null)

  if (selected.length > 1) {
    throw new AstraleError(
      'INVALID_FLAG',
      `Choose one admin target override, not ${selected.map((entry) => entry.label).join(', ')}`,
      'Use --admin <bookmark> or --admin-url <url> for admin operations.',
    )
  }

  const first = selected[0]
  if (!first) return null
  if (first.kind === 'url') {
    return {
      kind: 'url',
      url: first.value,
      source: 'admin-url',
    }
  }
  return {
    kind: 'instance',
    instance: first.value,
    source: 'admin',
  }
}

function bookmarkTarget(
  store: InstanceStore,
  identifier: string,
  source: AdminTargetSource,
  configured: boolean,
  domainIssuer: string,
): ResolvedAdminTarget {
  const key = resolveInstanceKey(store, identifier)
  const entry = key ? store.instances[key] : undefined
  if (!key || !entry?.url) {
    throw new AstraleError(
      'ADMIN_TARGET_NOT_FOUND',
      `Admin target "${identifier}" is not bookmarked.`,
      `Bookmark it first: astrale instance bookmark ${identifier} --url <admin-url>`,
    )
  }
  return {
    name: key,
    registrationSlug: key,
    url: entry.url,
    kernelIssuer: entry.issuer ?? entry.url,
    domainIssuer: requireDomainIssuer(
      entry.domainIssuer ?? (configured ? domainIssuer : undefined),
      `Admin bookmark "${key}"`,
    ),
    defaultIdentity: entry.defaultIdentity,
    ...(entry.caFile ? { caFile: entry.caFile } : {}),
    source,
    configured,
  }
}

function directTarget(input: {
  url: string
  kernelIssuer?: string
  domainIssuer?: string
  name: string
  source: AdminTargetSource
  configured: boolean
}): ResolvedAdminTarget {
  validateUrl(input.url)
  return {
    name: input.name,
    registrationSlug: input.name,
    url: input.url,
    kernelIssuer: input.kernelIssuer ?? input.url,
    domainIssuer: requireDomainIssuer(input.domainIssuer, 'Direct Admin target'),
    source: input.source,
    configured: input.configured,
  }
}

function requireDomainIssuer(value: string | undefined, label: string): string {
  if (value !== undefined) {
    validateUrl(value)
    return value
  }
  throw new AstraleError(
    'ADMIN_DOMAIN_ISSUER_MISSING',
    `${label} has no Domain issuer for token exchange.`,
    'Configure domainIssuer or pass --domain-issuer <url>; there is no legacy token fallback.',
  )
}

export const ORGANIZATION_OPTION = {
  flags: '--organization <path>',
  description:
    'Organization the instance is for, as @<id> (required when you may create in more than one)',
}

export const PLACE_OPTION = {
  flags: '--on <path>',
  description:
    'Fleet or Host to create on, as @<id> (required when the subscription opens more than one)',
}

export const FLEET_OPTION = {
  flags: '--fleet <path>',
  description: 'Fleet path, as @<id>',
}
