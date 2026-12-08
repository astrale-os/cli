/**
 * The SDK's reading of a Domain's code: `analyseBehavior` from the Project's runtime module, keyed
 * by the Schema Studio read. Studio keeps no reading of its own; it reads the behavior data
 * (`./overlay`).
 *
 * Studio reads a Project, not a Build, so it hands the SDK the Schema alone and the behavior data
 * holds every callable the runtime lists, and every Query and Mutation the Project declares,
 * imported by the runtime or not. A Schema that does not compile, or a runtime module the Project's
 * configuration does not name statically, leaves no behavior data.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { DeploymentReader } from '../../../../src/admin/registry/deployment'
import type { DomainEnvironment, SchemaIR, SchemaOverlay } from '../../../shared/contracts/schema'

import {
  analyseBehavior,
  bundle,
  ExtensionReadError,
  readBehavior,
  readDeploymentExtensions,
  schema,
  type Behavior,
  type ExtensionSet,
} from '../../../../src/lib/behavior'
import { activeProviders, servedEnvironment, unknown } from '../environment'
import { behaviorOverlay, NO_BEHAVIOR } from './overlay'

/**
 * The behavior data of the Domain at `projectDir`, read from its `runtime` module (from
 * `projectDir`) with its canonical Schema and its closure.
 */
export function projectBehavior(args: {
  projectDir: string
  /** the runtime module the Project names (`entrypoints.runtime`); null when it cannot be read */
  runtime: string | null
  /** the canonical V1 root the Schema read admitted or previewed */
  root: unknown
  /** its dependency Schemas; absent for a preview */
  closure?: readonly unknown[] | null
}): Behavior | null {
  if (args.runtime === null) return null
  try {
    const accepted = bundle.accept({
      format: bundle.FORMAT,
      version: bundle.VERSION,
      root: args.root,
      closure: args.closure ?? [],
    })
    const compiled = schema.compile(accepted.root)
    const read = (module: string) =>
      analyseBehavior({ projectDir: args.projectDir, runtime: module, schema: compiled })
    return withAuthoredDefinitions(read(args.runtime), definitionModules(args.projectDir), read)
  } catch {
    return null
  }
}

/**
 * The behavior data with the Queries and Mutations of the `modules` the runtime does not import: a
 * View's, or one no module imports yet. The SDK reads what a build selects; Studio lists every
 * definition the Project declares (Data Ask, the Views lens). Each such module is read as the root
 * of a reading of its own, which finds no Runtime there: only its definitions, and the inputs they
 * name, are kept.
 */
export function withAuthoredDefinitions(
  behaviorData: Behavior,
  modules: readonly string[],
  read: (module: string) => Behavior,
): Behavior {
  const queries = { ...behaviorData.queries }
  const mutations = { ...behaviorData.mutations }
  const inputs = { ...behaviorData.inputs }
  const seen = new Set(
    [...Object.values(queries), ...Object.values(mutations)].map((definition) => definition.file),
  )
  for (const module of modules) {
    if (seen.has(module)) continue
    const more = read(module)
    for (const [kept, found] of [
      [queries, more.queries],
      [mutations, more.mutations],
    ] as const) {
      for (const [id, definition] of Object.entries(found)) {
        kept[id] ??= definition
        seen.add(definition.file)
      }
    }
    for (const [key, shape] of Object.entries(more.inputs ?? {})) inputs[key] ??= shape
    seen.add(module)
  }
  return {
    ...behaviorData,
    queries,
    mutations,
    ...(Object.keys(inputs).length > 0 ? { inputs } : {}),
  }
}

/** Directories the SDK reads no authored source in. */
const UNREAD_DIRECTORIES = new Set([
  '.astrale',
  '.cache',
  '.git',
  '.history',
  '__tests__',
  'dist',
  'node_modules',
])

/**
 * The authored modules of the Project at `projectDir` that declare a Query or a Mutation, as the
 * behavior data locates them: POSIX paths relative to it, in code-point order. Declarations and
 * tests aside, as the SDK sets them aside.
 */
export function definitionModules(projectDir: string): string[] {
  const found: string[] = []
  const visit = (relative: string) => {
    for (const entry of readdirSync(join(projectDir, relative), { withFileTypes: true })) {
      const path = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (!UNREAD_DIRECTORIES.has(entry.name)) visit(path)
      } else if (
        entry.isFile() &&
        /\.[cm]?[jt]sx?$/.test(entry.name) &&
        !/\.d\.[cm]?ts$/.test(entry.name) &&
        !/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry.name) &&
        /\bdefine(?:Query|Mutation)\b/.test(readFileSync(join(projectDir, path), 'utf8'))
      ) {
        found.push(path)
      }
    }
  }
  visit('')
  return found.sort()
}

/**
 * The behavior data a deployment serves, when the SDK's reader reads it: a version of the major it
 * reads, valid against the format's JSON Schema. Absent, of another major or invalid: none, and
 * Studio shows what the release states.
 */
export function servedBehavior(set: ExtensionSet | undefined): Behavior | null {
  const reading = readBehavior(set)
  return reading.status === 'compatible' ? reading.behavior : null
}

/**
 * The behavior data a deployment serves, if any, and the environment its Runtime declares, from
 * the same set; `retry` when it could not answer now. No environment when no deployment was asked.
 */
export interface ServedBehaviorData {
  behaviorData: Behavior | null
  environment?: DomainEnvironment
  /** the Provider id the deployed runtime binds, by Integration key, where its set says it */
  active?: Readonly<Record<string, string>>
  retry: boolean
}

export const NO_BEHAVIOR_DATA: ServedBehaviorData = { behaviorData: null, retry: false }

/**
 * The behavior data in the set `read` reads from a deployment, with its environment data. A set
 * the deployment serves invalid, or for another release or Schema, is none for good; one it could
 * not serve now is read again (`retry`).
 */
export async function servedBehaviorData(
  read: () => Promise<ExtensionSet | undefined>,
): Promise<ServedBehaviorData> {
  try {
    const set = await read()
    return {
      behaviorData: servedBehavior(set),
      environment: servedEnvironment(set),
      active: activeProviders(set),
      retry: false,
    }
  } catch (error) {
    const final = error instanceof ExtensionReadError && error.code !== 'EXTENSIONS_UNAVAILABLE'
    return {
      behaviorData: null,
      environment: unknown(
        final
          ? 'What its deployment serves of it is not readable.'
          : 'Its deployment did not answer.',
      ),
      retry: !final,
    }
  }
}

/**
 * The overlay of a Schema a deployment serves for: its behavior data and its environment, when it
 * serves them, each Integration's active Provider where the set says which, and no source spans,
 * since no source is read.
 */
export function servedOverlay(
  served: ServedBehaviorData,
  at: { origin: string; ir: SchemaIR },
): SchemaOverlay {
  return {
    ...(served.behaviorData
      ? behaviorOverlay(served.behaviorData, {
          ...at,
          ...(served.active ? { active: served.active } : {}),
        })
      : NO_BEHAVIOR),
    sourceSpans: {},
    ...(served.environment ? { environment: served.environment } : {}),
  }
}

/**
 * The behavior data the deployment of a Publication serves, for its release and its Schema
 * `subject`.
 */
export function publishedBehaviorData(
  reader: DeploymentReader,
  place: { url: string; releaseDigest: string },
  subject: { origin: string; revision: string },
): Promise<ServedBehaviorData> {
  return servedBehaviorData(async () => {
    const served = await readDeploymentExtensions(place.url, {
      release: place.releaseDigest,
      ...extensionReads(reader),
    })
    if (served.status === 'absent') return undefined
    const described = served.set.subject
    if (described.origin !== subject.origin || described.revision !== subject.revision)
      throw new ExtensionReadError('EXTENSIONS_MISMATCH', 'The set describes another Schema.')
    return served.set
  })
}

/** How the SDK fetches a deployment's extension set, and until when. */
export interface ExtensionReads {
  fetch: typeof globalThis.fetch
  signal: AbortSignal
}

/** A deployment's extension set, fetched as Studio reads what deployments serve: bounded. */
export function extensionReads(reader: DeploymentReader): ExtensionReads {
  const fetch = (input: string | URL | Request, init?: RequestInit) =>
    reader.fetch(input instanceof Request ? input.url : String(input), init ?? {})
  return {
    fetch: fetch as typeof globalThis.fetch,
    signal: AbortSignal.timeout(reader.timeoutMs),
  }
}
