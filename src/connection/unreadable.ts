import type { ClientSession } from '@astrale-os/sdk/client/session'

import { ClientError } from '@astrale-os/sdk/client'

import pkg from '../../package.json' with { type: 'json' }
import { AstraleError } from '../errors'

/** One refusal of a decoder: where it applies, when the decoder says, and why. */
export interface Refusal {
  readonly code?: string
  readonly pointer?: string
  readonly message: string
}

/** Causes are data and may be cyclic: a chain is read this deep at most. */
const MAXIMUM_CAUSES = 8

/**
 * Data this CLI received, from a Kernel, a registry or a release, that its decoders refuse.
 *
 * Every decoder the CLI runs on received data is strict. A Bundle is content-addressed, so a field
 * this CLI does not know may change what the Bundle means: the CLI never drops it to read on. Data
 * a newer SDK or Kernel produced is therefore unreadable on every command until the CLI is updated,
 * and the failure says so, never as an internal error.
 */
export class CliOutdatedError extends AstraleError {
  constructor(subject: string, refusals: readonly Refusal[], options?: ErrorOptions) {
    const [first, ...rest] = refusals
    const reason =
      first === undefined
        ? ''
        : `: ${first.pointer ? `${first.pointer}: ` : ''}${first.message.replace(/\.$/u, '')}${
            rest.length === 0 ? '' : ` (and ${rest.length} more)`
          }`
    super(
      'CLI_OUTDATED',
      `This CLI (${pkg.version}) cannot read ${subject}${reason}.`,
      'A newer Astrale SDK or Kernel produced it. Update the CLI: astrale update; for a Domain on a beta SDK (@astrale-os/create-astrale-domain@beta): astrale update --channel beta',
      options,
    )
    this.details = { cliVersion: pkg.version, refusals }
  }
}

/**
 * The failure a decoder of received data raised, typed; `undefined` for any other failure.
 * A Bundle's refusal is recognized wherever the CLI decoded it, however it was wrapped.
 */
export function unreadableData(error: unknown): CliOutdatedError | undefined {
  const refusals = bundleRefusals(error)
  return refusals === undefined
    ? undefined
    : new CliOutdatedError('a Domain Bundle', refusals, { cause: error })
}

function bundleRefusals(error: unknown): readonly Refusal[] | undefined {
  let cause = error
  for (let depth = 0; cause instanceof Error && depth < MAXIMUM_CAUSES; depth += 1) {
    if (isBundleError(cause)) {
      return cause.diagnostics.map(({ code, pointer, message }) => ({ code, pointer, message }))
    }
    cause = cause.cause
  }
  return undefined
}

/**
 * A Bundle decoder's refusal: `bundle.Error` of the SDK's Schema entry, named `BundleError`, with
 * the diagnostics it refused the Bundle with. Told by that name and shape, not by its class: that
 * entry compiles the Kernel Schema when it loads, which every command that only reads a Kernel's
 * answers would otherwise pay on each start.
 */
function isBundleError(
  error: Error,
): error is Error & { readonly diagnostics: readonly Refusal[] } {
  if (error.name !== 'BundleError') return false
  const diagnostics: unknown = (error as { diagnostics?: unknown }).diagnostics
  return (
    Array.isArray(diagnostics) &&
    diagnostics.every(
      (each: unknown) =>
        typeof each === 'object' &&
        each !== null &&
        typeof (each as Refusal).message === 'string' &&
        ['string', 'undefined'].includes(typeof (each as Refusal).code) &&
        ['string', 'undefined'].includes(typeof (each as Refusal).pointer),
    )
  )
}

/** The messages of a failure and its causes, outermost first. */
function messages(error: unknown): readonly Refusal[] {
  const refusals: Refusal[] = []
  let cause = error
  for (let depth = 0; cause instanceof Error && depth < MAXIMUM_CAUSES; depth += 1) {
    if (cause.message.trim() !== '') refusals.push({ message: cause.message })
    cause = cause.cause
  }
  return refusals.length === 0 ? [{ message: String(error) }] : refusals
}

type SchemaApi = ClientSession['schema']

/** What each Schema introspection read decodes, named after what it was asked for. */
const INTROSPECTION: Readonly<Record<string, (args: readonly unknown[]) => string>> = {
  inspect: ([origin]) => `the installed Domain ${String(origin)}`,
  bundle: ([origin]) => `the installed Domain Bundle of ${String(origin)}`,
  dependencies: ([origin]) => `the dependencies of ${String(origin)}`,
  installed: () => 'the installed Domains',
}

/**
 * The Session, with each Schema introspection read typed when the Kernel's answer is refused.
 *
 * Kernel refusals, transport failures and the CLI's own failures stay as they are: the introspection
 * syscall admits only an origin the CLI already parsed, so any other failure is this CLI's decoder
 * refusing what the Kernel answered.
 */
export function decodingKernelAnswers(session: ClientSession): ClientSession {
  let schema: SchemaApi | undefined
  const wrap = (api: SchemaApi): SchemaApi =>
    Object.freeze(
      Object.fromEntries(
        Object.entries(api).map(([key, member]) => {
          const subject = INTROSPECTION[key]
          if (typeof member !== 'function' || subject === undefined) return [key, member]
          return [
            key,
            async (...args: unknown[]) => {
              try {
                return await Reflect.apply(member, api, args)
              } catch (error) {
                if (error instanceof AstraleError || error instanceof ClientError) throw error
                throw new CliOutdatedError(
                  subject(args),
                  bundleRefusals(error) ?? messages(error),
                  { cause: error },
                )
              }
            },
          ]
        }),
      ),
    ) as SchemaApi
  const methods = new Map<PropertyKey, unknown>()
  // A Proxy, because ClientSession is a class whose methods read its private state.
  return new Proxy(session, {
    get(target, key) {
      const member: unknown = Reflect.get(target, key, target)
      if (key === 'schema') return (schema ??= wrap(member as SchemaApi))
      if (typeof member !== 'function') return member
      if (!methods.has(key)) {
        methods.set(key, (...args: unknown[]) => Reflect.apply(member, target, args))
      }
      return methods.get(key)
    },
  })
}
