import { join } from 'node:path'
import { z } from 'zod'

import type { ConnectionTarget } from '../../connection/target'
import type { InstallFailure } from './install-call'

import { AstraleError } from '../../errors'
import { ASTRALE_HOME, savedRequests, type SavedRequests } from '../../state'
import { exactReference } from './version-reference'

/**
 * One rule: an operation id names one request. The CLI makes that request once and saves it before
 * it sends it. Until its outcome is known, `--operation <id>` means that saved request: it is sent
 * again as it was, with nothing read or planned again, so the Kernel answers the recorded outcome or
 * starts it once if it never started. A request planned again can differ, and the Kernel refuses
 * another request under the same id; under another id both can run, in any order.
 *
 * The schemas are strict and hold no delivery token: a request that carries one cannot be saved.
 */
const digest = z.templateLiteral(['sha256:', z.string()])
const pin = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('release'), release: digest, build: digest }),
  z.strictObject({ kind: z.literal('artifact'), artifact: digest }),
])

const installRequest = z.strictObject({
  operation: z.uuid(),
  mode: z.enum(['online', 'maintenance']).optional(),
  validation: z
    .strictObject({
      scope: z.enum(['incremental', 'full']).optional(),
      counts: z.enum(['sample', 'exact']).optional(),
    })
    .optional(),
  domains: z
    .array(
      z.strictObject({
        release: z.strictObject({ url: z.string(), digest: z.string().optional() }),
        currentRevision: z.string().nullable().optional(),
        consent: z
          .strictObject({
            issuer: z.strictObject({ from: z.string(), to: z.string() }),
            previous: z.literal('revoke').optional(),
          })
          .optional(),
      }),
    )
    .min(1),
})

/** What the plan read of one reference, for the report of its install. */
const plannedReference = z.strictObject({
  reference: z.string(),
  origin: z.string().nullable(),
  url: z.string(),
  version: z.string().optional(),
  yanked: z.literal(true).optional(),
  pin: pin.nullable(),
  previous: z.strictObject({ revision: z.string(), pin, issuer: z.string() }).nullable(),
  /** CT24: the issuer it replaces, its replacement, and whether the replaced one drains or is revoked. */
  consent: z
    .strictObject({ from: z.string(), to: z.string(), previous: z.enum(['drain', 'revoke']) })
    .optional(),
  line: z.enum(['same', 'cross']).optional(),
})

const uninstallRequest = z.strictObject({
  operation: z.uuid(),
  domains: z.array(z.string()).min(1),
  data: z.strictObject({ mode: z.enum(['safe', 'destructive']) }),
})

/** The Instance a request was sent to and the local identity that sent it, if one was selected. */
const sentBy = { instance: z.string(), identity: z.string().nullable() }

const savedInstall = z.strictObject({
  version: z.literal(1),
  lifecycle: z.literal('install'),
  ...sentBy,
  request: installRequest,
  references: z.array(plannedReference).min(1),
})
const savedUninstall = z.strictObject({
  version: z.literal(1),
  lifecycle: z.literal('uninstall'),
  ...sentBy,
  request: uninstallRequest,
})
const savedOperation = z.discriminatedUnion('lifecycle', [savedInstall, savedUninstall])

export type SavedInstall = z.infer<typeof savedInstall>
export type SavedUninstall = z.infer<typeof savedUninstall>
export type SavedOperation = z.infer<typeof savedOperation>
export type PlannedReference = z.infer<typeof plannedReference>
export type SavedOperations = SavedRequests<SavedOperation>

export function savedOperations(
  directory = join(ASTRALE_HOME, 'operations', 'pending'),
): SavedOperations {
  return savedRequests(directory, savedOperation)
}

/**
 * The saved request `operation` names, if its outcome is not known yet. One another CLI version
 * saved, or that cannot be read back, is none: the command then plans its own.
 */
export async function findSavedOperation(
  operations: SavedOperations,
  operation: string,
): Promise<SavedOperation | undefined> {
  const saved = await operations.read(operation).catch(() => undefined)
  return saved?.request.operation === operation ? saved : undefined
}

/** The Instance and the local identity of a command, as its saved request names them. */
export function sender(
  target: ConnectionTarget,
  identity: string | undefined,
): Pick<SavedOperation, 'instance' | 'identity'> {
  return { instance: target.kernelIssuer, identity: identity ?? null }
}

/** What an install or uninstall command asks for, in the terms that tell two requests apart. */
export interface AskedOperation {
  readonly lifecycle: 'install' | 'uninstall'
  /** The references of an install as written, or the origins of an uninstall. */
  readonly roots: readonly string[]
  /** The flags that change what the request does, defaults left out. */
  readonly flags: readonly string[]
  readonly instance: string
  readonly identity: string | null
}

/** The flags of an install that change what its request does. */
export function installFlags(opts: {
  readonly mode?: string
  readonly validationScope?: string
  readonly validationCounts?: string
  readonly revokePrevious?: boolean
}): readonly string[] {
  return [
    ...(opts.mode === 'maintenance' ? ['--mode maintenance'] : []),
    ...(opts.validationScope === 'full' ? ['--validation-scope full'] : []),
    ...(opts.validationCounts === 'exact' ? ['--validation-counts exact'] : []),
    ...(opts.revokePrevious === true ? ['--revoke-previous'] : []),
  ]
}

/** The flags of an uninstall that change what its request does. */
export function uninstallFlags(opts: { readonly destructive?: boolean }): readonly string[] {
  return opts.destructive === true ? ['--destructive'] : []
}

/**
 * The saved request the command's `--operation` names, admitted only when the command asks for that
 * request: its lifecycle, its Domains, its flags, its Instance and its identity. Any other is
 * refused before anything is sent, never replaced by the saved one, with the exit status of an
 * operation conflict. What only concerns the CLI (waits, confirmations, a delivery token, a consent
 * already in the saved request) is not compared.
 */
export function admitSavedOperation<Kind extends SavedOperation['lifecycle']>(
  saved: SavedOperation,
  asked: AskedOperation & { readonly lifecycle: Kind },
): Extract<SavedOperation, { readonly lifecycle: Kind }> | InstallFailure {
  const kept = askedBy(saved)
  const named = (root: string) =>
    saved.lifecycle === 'install'
      ? (saved.references.find(
          (entry) => exactName(entry) === root || sameReference(entry.reference, root),
        )?.reference ?? root)
      : root
  // Only an issuer change can revoke: without one in the saved request, the flag asked for nothing.
  const changes = saved.lifecycle !== 'install' || saved.references.some(({ consent }) => consent)
  const flags = asked.flags.filter((flag) => changes || flag !== '--revoke-previous')
  if (described({ ...asked, roots: asked.roots.map(named), flags }) !== described(kept)) {
    const error = new AstraleError(
      'OPERATION_MISMATCH',
      `Operation ${saved.request.operation} is ${described(kept)}, whose outcome is not known yet, ` +
        'and this command asks for something else. Nothing was sent.',
      `Run that ${saved.lifecycle} with this --operation first: it returns the recorded outcome, ` +
        'or starts it once if it never did.',
    )
    return { error, render: 'input', exitCode: 5 }
  }
  return saved as Extract<SavedOperation, { readonly lifecycle: Kind }>
}

/** A reference by the exact version it resolved to, else as written. */
export function exactName(entry: PlannedReference): string {
  const { origin, version, reference } = entry
  return origin === null || version === undefined ? reference : exactReference({ origin, version })
}

/** Whether two written references are one: a deployment URL in any spelling of it. */
function sameReference(left: string, right: string): boolean {
  if (left === right) return true
  return URL.canParse(left) && URL.canParse(right) && new URL(left).href === new URL(right).href
}

function askedBy(saved: SavedOperation): AskedOperation {
  const { lifecycle, instance, identity } = saved
  if (saved.lifecycle === 'uninstall') {
    const { domains, data } = saved.request
    const flags = uninstallFlags({ destructive: data.mode === 'destructive' })
    return { lifecycle, roots: domains, flags, instance, identity }
  }
  const { mode, validation, domains } = saved.request
  return {
    lifecycle,
    roots: saved.references.map(({ reference }) => reference),
    flags: installFlags({
      mode,
      validationScope: validation?.scope,
      validationCounts: validation?.counts,
      revokePrevious: domains.some(({ consent }) => consent?.previous === 'revoke'),
    }),
    instance,
    identity,
  }
}

/** One request in words: two that read the same ask for the same. */
function described({ lifecycle, roots, flags, instance, identity }: AskedOperation): string {
  return (
    `the ${lifecycle} of ${[...new Set(roots)].sort().join(', ')}` +
    `${flags.length === 0 ? '' : ` with ${flags.join(' ')}`} on ${instance}` +
    (identity === null ? '' : ` as ${identity}`)
  )
}
