import type { DomainBundle, DomainInfo, SchemaApi } from '@astrale-os/sdk/client/schema'

import { ResponseError } from '@astrale-os/sdk/client'
import { ClassKey } from '@astrale-os/sdk/graph/class'
import { Path } from '@astrale-os/sdk/graph/path'

import type { KernelCommandOpts } from '../connection'
import type { CommandDefinition } from '../program/index'

import { runKernelCommand } from '../connection'
import { AstraleError } from '../errors'
import { failInput } from '../lib/terminal/log'
import { output } from '../lib/terminal/output'

type IntrospectOpts = KernelCommandOpts & { bundle?: boolean }

interface IntrospectDependencies {
  readonly runKernelCommand: typeof runKernelCommand
}

const defaultIntrospectDependencies = Object.freeze({ runKernelCommand })

export async function introspectCommand(
  target: string,
  opts: IntrospectOpts,
  dependencies: Partial<IntrospectDependencies> = {},
): Promise<void> {
  const introspect = { ...defaultIntrospectDependencies, ...dependencies }
  let origin: string
  let path: Path
  try {
    ;({ origin, path } = parseIntrospectTarget(target))
  } catch (error) {
    failInput(error, opts)
  }
  const wantsCallable = isCallablePath(path)

  await introspect.runKernelCommand({
    opts,
    label: `Introspect ${origin}`,
    reads: true,
    fn: async ({ session }) => {
      if (wantsCallable) {
        const result = await readInstalledDomain(session.schema, origin, true)
        // Describing a callable admits the Bundle with the SDK's Schema entry, which compiles the
        // Kernel Schema: only this read loads it.
        const { describeCallableFromBundle } = await import('./introspect-callable')
        const described = describeCallableFromBundle(path, result.bundle)
        if (described === undefined)
          throw new AstraleError(
            'CALL_DESCRIBE_UNAVAILABLE',
            `No callable matches ${path.raw} in the installed schema.`,
            `Inspect installed methods with \`astrale introspect ${origin} --bundle\`.`,
          )
        return described
      }
      return readInstalledDomain(session.schema, origin, opts.bundle === true)
    },
    format: (value, format) => output(value, format),
  })
}

function readInstalledDomain(
  schema: Pick<SchemaApi, 'inspect' | 'bundle'>,
  origin: string,
  includeBundle: true,
): Promise<DomainBundle>
function readInstalledDomain(
  schema: Pick<SchemaApi, 'inspect' | 'bundle'>,
  origin: string,
  includeBundle: false,
): Promise<DomainInfo>
function readInstalledDomain(
  schema: Pick<SchemaApi, 'inspect' | 'bundle'>,
  origin: string,
  includeBundle: boolean,
): Promise<DomainInfo | DomainBundle>
async function readInstalledDomain(
  schema: Pick<SchemaApi, 'inspect' | 'bundle'>,
  origin: string,
  includeBundle: boolean,
): Promise<DomainInfo | DomainBundle> {
  try {
    return await (includeBundle ? schema.bundle(origin) : schema.inspect(origin))
  } catch (error) {
    if (isSchemaNotFound(error)) {
      throw new AstraleError(
        'DOMAIN_NOT_INSTALLED',
        `Domain "${origin}" is not installed on the target instance.`,
      )
    }
    throw error
  }
}

function isSchemaNotFound(error: unknown): boolean {
  if (!(error instanceof ResponseError) || error.code !== 1003) return false
  const reason = error.reason
  return (
    reason !== null &&
    typeof reason === 'object' &&
    !Array.isArray(reason) &&
    (reason as Readonly<Record<string, unknown>>).code === 'SCHEMA_NOT_FOUND'
  )
}

export function parseIntrospectTarget(target: string): { origin: string; path: Path } {
  const raw = target.startsWith('/') || target.startsWith('@') ? target : `/:${target}`
  let path: Path
  try {
    path = Path.parse(raw)
  } catch (error) {
    throw new AstraleError(
      'PATH_INVALID',
      error instanceof Error ? error.message : 'Invalid introspect target',
    )
  }
  const last = path.ast.steps.at(-1)
  if (last?.kind === 'method' && last.dispatch === 'instance') {
    return { origin: ClassKey.ref(last.class).origin, path }
  }
  if (path.ast.anchor.kind !== 'domain') {
    throw new AstraleError(
      'NOT_A_DOMAIN',
      'Use a Domain origin or an instance Method Path; a bare @id does not identify a schema.',
    )
  }
  const origin = path.ast.anchor.origin
  return { origin, path }
}

function isCallablePath(path: Path): boolean {
  const last = path.ast.steps.at(-1)
  if (last === undefined) return false
  if (last.kind === 'method') return true
  return last.kind === 'projection' && last.projection.kind === 'function'
}

export default {
  name: 'introspect',
  description: 'Read installed Domain schema from the Kernel Schema syscall',
  afterHelpText: `
Behavior:
  Calls the public SDK Schema API for one installed Domain. A bare origin
  (kernel.astrale.ai or /:kernel.astrale.ai) prints its exact revision,
  generation, publication, readiness, capabilities, and bindings. --bundle
  includes the schema bundle. A method or Function Path projects that
  callable's input/output from the installed bundle. Instance Method Paths
  may start with @id; their qualified Method key selects the schema without
  reading or invoking the receiver.

Examples:
  $ astrale introspect kernel.astrale.ai
  $ astrale introspect /:kernel.astrale.ai --bundle
  $ astrale introspect /:kernel.astrale.ai:class.Identity:whois
  $ astrale introspect @note::notes.example:class.Note.method.archive
`,
  arguments: [{ name: 'target', description: 'Domain origin or canonical Path' }],
  options: [{ flags: '--bundle', description: 'Include the installed schema bundle' }],
  action: async (target, opts) => {
    await introspectCommand(target as string, opts as IntrospectOpts)
  },
} satisfies CommandDefinition
