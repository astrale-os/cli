/**
 * A Domain's own Query, run on an instance as one reader: the Query module the Domain writes, read
 * through the SDK the Domain installs (`runQuery`), every document it sends going to the
 * instance's graph under the reader's session. What it read is kept as it went, and drawn as a
 * graph: each Node an answer names, each Edge a step of the Query followed between two of them.
 *
 * The Query is the Domain's code: its filters, order and bounds are its own, unlike the
 * approximate reading the Query tab makes of a local Dataset.
 */

import { existsSync } from 'node:fs'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

import type { LiveGraph, LiveQueryResult } from '../../shared/contracts/live'
import type { StudioCoreEdge, StudioCoreNode } from '../../shared/contracts/schema'

import { errorMessage } from '../../shared/error-message'
import { installedSdkExport } from '../introspect/island'
import { createFactCache } from '../reads/fact-cache'

const QUERY = 'astrale.query/7'
/** The most Nodes a run draws; past it the graph says it is cut. */
const NODE_LIMIT = 400
/** The most Nodes read by reference whose names are read after the run. */
const NAMES_LIMIT = 400

type Module = Record<string, unknown>

interface Island {
  readonly query: Module
  readonly domain: unknown
  readonly runQuery: (
    client: { query(document: unknown, options?: unknown): Promise<unknown> },
    domain: unknown,
    query: unknown,
    input: unknown,
  ) => Promise<unknown>
}

/** When the Query's file and the Domain's schema last changed: a newer one is built again. */
async function stampOf(root: string, file: string, schema: string): Promise<string> {
  const times = await Promise.all(
    [join(root, file), schema].map((path) =>
      stat(path).then(
        (found) => found.mtimeMs,
        () => 0,
      ),
    ),
  )
  return times.join(':')
}

/**
 * The Query module, the Domain's schema and the Domain's SDK, bundled together so they share one
 * copy of the SDK, as the Domain's own tests read them (`schema.resolve(domain)`).
 */
async function build(root: string, file: string, schemaPath: string): Promise<Island> {
  if (!existsSync(schemaPath)) throw new Error('The Domain’s schema index cannot be found.')
  const temporary = await mkdtemp(join(tmpdir(), 'astrale-studio-live-query-'))
  try {
    const wrapper = join(temporary, 'entry.ts')
    await writeFile(
      wrapper,
      [
        `import * as query from ${JSON.stringify(join(root, file))}`,
        `import * as domainSchema from ${JSON.stringify(schemaPath)}`,
        `import * as sdkQuery from ${JSON.stringify(await installedSdkExport(root, './query'))}`,
        `import * as sdkSchema from ${JSON.stringify(await installedSdkExport(root, './schema'))}`,
        `export { query, domainSchema, sdkQuery, sdkSchema }`,
      ].join('\n'),
    )
    const built = await Bun.build({
      entrypoints: [wrapper],
      outdir: temporary,
      target: 'bun',
      format: 'cjs',
      packages: 'bundle',
    })
    if (!built.success)
      throw new Error(`The Query does not build: ${built.logs.map(String).join('\n')}`)
    const output = built.outputs.find((candidate) => candidate.kind === 'entry-point')
    if (!output) throw new Error('The Query does not build: no entry point.')
    const source = await output.text()
    const module = { exports: {} as Module }
    const require = createRequire(pathToFileURL(join(root, 'package.json')))
    ;(
      new Function(`return (\n${source}\n);`)() as (
        exports: Module,
        require: NodeRequire,
        module: { exports: Module },
        filename: string,
        directory: string,
      ) => void
    )(module.exports, require, module, output.path, dirname(output.path))
    const { query, domainSchema, sdkQuery, sdkSchema } = module.exports as Record<string, Module>
    const resolve = (sdkSchema?.schema as { resolve?: (schema: unknown) => unknown } | undefined)
      ?.resolve
    const runQuery = sdkQuery?.runQuery
    if (typeof resolve !== 'function' || typeof runQuery !== 'function')
      throw new Error('The Domain’s SDK has no runQuery: it predates Queries run by the Studio.')
    return {
      query: query ?? {},
      domain: resolve(domainSchema?.schema),
      runQuery: runQuery as Island['runQuery'],
    }
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}

/**
 * Each Query's island, by the module and schema it was built from and when they last changed: a
 * newer one is another island, and the old one is dropped with the least recently read. Runs that
 * ask at once share one build; a build that fails is not kept.
 */
const islands = createFactCache<Island>(
  { freshMs: Infinity, keeps: () => true, bound: 24 },
  (key) => {
    const [root, file, schema] = key.split('\n') as [string, string, string]
    return build(root, file, schema)
  },
)

async function islandOf(root: string, file: string, schema: string): Promise<Island> {
  return islands.read(`${root}\n${file}\n${schema}\n${await stampOf(root, file, schema)}`)
}

// ── What a run read, as a graph ─────────────────────────────────────────────────────────────

interface Document {
  readonly list?: {
    readonly nodes?: unknown
    readonly edges?: unknown
    readonly with?: readonly With[]
  }
}

interface With {
  readonly name: string
  readonly via?: readonly unknown[]
  readonly direction?: 'outgoing' | 'incoming'
  readonly with?: readonly With[]
}

interface Item {
  readonly fact?: unknown
  readonly class?: unknown
  readonly branches?: Readonly<Record<string, { readonly items?: readonly Item[] }>>
  readonly source?: Item
  readonly target?: Item
}

interface Answer {
  readonly facts?: readonly { readonly fact?: unknown; readonly values?: Record<string, unknown> }[]
  readonly list?: { readonly items?: readonly Item[] }
}

/** A Class or relationship as a dataset writes it: its name at home, its Key elsewhere. */
function written(key: string, origin: string): string {
  const home = `${origin}:class.`
  return key.startsWith(home) ? key.slice(home.length) : key
}

class Drawing {
  readonly nodes = new Map<string, { className: string; data: Record<string, unknown> }>()
  readonly edges = new Map<string, StudioCoreEdge>()
  cut = false

  constructor(private readonly origin: string) {}

  node(id: string, cls: unknown, values?: Record<string, unknown>) {
    const known = this.nodes.get(id)
    if (known) {
      if (values) Object.assign(known.data, values)
      return
    }
    if (this.nodes.size >= NODE_LIMIT) {
      this.cut = true
      return
    }
    this.nodes.set(id, {
      className: typeof cls === 'string' ? written(cls, this.origin) : 'Node',
      data: { ...values },
    })
  }

  edge(relation: unknown, from: string, to: string) {
    if (typeof relation !== 'string') return
    const edgeName = written(relation, this.origin)
    const key = `${edgeName}\n${from}\n${to}`
    if (!this.edges.has(key)) this.edges.set(key, { from, to, edgeName })
  }

  /** One answer, read beside the document that asked it. */
  read(document: Document, answer: Answer) {
    const values = new Map<string, Record<string, unknown>>()
    for (const fact of answer.facts ?? [])
      if (typeof fact.fact === 'string' && fact.values) values.set(fact.fact, fact.values)
    const visit = (item: Item, withs: readonly With[] | undefined): string | undefined => {
      let id: string | undefined
      if (typeof item.fact === 'string') {
        id = item.fact
        this.node(id, item.class, values.get(id))
      } else if (item.fact && typeof item.fact === 'object') {
        // an Edge listed: its two ends, by reference or by value
        const fact = item.fact as { class?: unknown; source?: unknown; target?: unknown }
        const source = item.source ? visit(item.source, undefined) : undefined
        const target = item.target ? visit(item.target, undefined) : undefined
        const from = source ?? (typeof fact.source === 'string' ? fact.source : undefined)
        const to = target ?? (typeof fact.target === 'string' ? fact.target : undefined)
        if (from && to && this.nodes.has(from) && this.nodes.has(to))
          this.edge(fact.class ?? item.class, from, to)
      }
      for (const entry of withs ?? []) {
        const branch = item.branches?.[entry.name]
        for (const child of branch?.items ?? []) {
          const reached = visit(child, entry.with)
          if (!id || !reached || !this.nodes.has(reached)) continue
          // the step's relationship, when it names one
          const relation = entry.via?.length === 1 ? entry.via[0] : undefined
          if (entry.direction === 'incoming') this.edge(relation, reached, id)
          else this.edge(relation, id, reached)
        }
      }
      return id
    }
    for (const item of answer.list?.items ?? []) visit(item, document.list?.with)
  }

  /** The Nodes read by reference only: no value, so no name to show. */
  unnamed(): string[] {
    return [...this.nodes]
      .filter(([, node]) => Object.keys(node.data).length === 0)
      .map(([id]) => id)
  }

  graph(reads: number, ms: number): LiveGraph {
    const nodes: StudioCoreNode[] = [...this.nodes].map(([id, node]) => ({
      path: id,
      className: node.className,
      data: node.data,
    }))
    return { nodes, edges: [...this.edges.values()], reads, ms, ...(this.cut ? { cut: true } : {}) }
  }
}

// ── Running ──────────────────────────────────────────────────────────────────────────────────

export interface GraphClient {
  query(document: unknown, options?: unknown): Promise<unknown>
}

/**
 * The session's graph narrowed to reading: a Query of `astrale.query/7` (exactly one of list,
 * exists or count, which the Kernel answers on its query path) passes; anything else, a mutation
 * or the legacy query form among them, is refused before it leaves the server. Live hands only
 * this to what it runs on an instance, as its root or as an identity it views it as.
 */
export function readOnlyGraph(graph: GraphClient): GraphClient {
  return Object.freeze({
    query(document: unknown, options?: unknown) {
      const protocol =
        typeof document === 'object' && document !== null
          ? (document as { query?: unknown }).query
          : undefined
      if (protocol !== QUERY)
        return Promise.reject(new TypeError(`Live only reads: a Query of ${QUERY}.`))
      return graph.query(document, options)
    },
  })
}

/** The Kernel's ACCESS_DENIED: the caller is authenticated, and may not read this. */
const ACCESS_DENIED = 2004

/** Whether the Kernel refused the reader access: what it may see, not a failure to read. */
export function deniedOf(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === ACCESS_DENIED
}

/** A refusal of the Kernel, as opposed to a Query that cannot run. */
function refusal(error: unknown): boolean {
  const said = `${(error as { code?: unknown })?.code ?? ''} ${errorMessage(error)}`
  return /forbidden|denied|refus|not allowed|unauthori[sz]ed|permission/iu.test(said)
}

/** An input the Query's own parse rejects. */
function invalid(error: unknown): boolean {
  const name = (error as { name?: unknown })?.name
  return (
    name === 'ZodError' || /invalid input|expected .* received|input/iu.test(errorMessage(error))
  )
}

export async function runLiveQuery(input: {
  readonly root: string
  /** the Domain's schema index, its `defineSchema` export */
  readonly schema: string
  readonly origin: string
  readonly file: string
  readonly exported: string
  readonly value: unknown
  readonly graph: GraphClient
  readonly signal: AbortSignal
}): Promise<LiveQueryResult> {
  let island: Island
  try {
    island = await islandOf(input.root, input.file, input.schema)
  } catch (error) {
    return { ok: false, kind: 'build', error: errorMessage(error) }
  }
  const query = island.query[input.exported]
  if (!query)
    return { ok: false, kind: 'build', error: `${input.file} exports no ${input.exported}.` }

  const drawing = new Drawing(input.origin)
  let reads = 0
  // whether the Kernel refused the reader access, however the Domain's SDK says the error after
  let denied = false
  const options = { signal: input.signal }
  const recording: GraphClient = {
    async query(document, given) {
      reads += 1
      try {
        const answer = (await input.graph.query(document, given ?? options)) as Answer
        drawing.read(document as Document, answer)
        return answer
      } catch (error) {
        denied ||= deniedOf(error)
        throw error
      }
    },
  }
  const started = Date.now()
  try {
    await island.runQuery(recording, island.domain, query, input.value)
  } catch (error) {
    if (input.signal.aborted) return { ok: false, kind: 'error', error: 'Stopped.' }
    return {
      ok: false,
      kind: denied
        ? 'denied'
        : /QUERY_CLASS/u.test(errorMessage(error))
          ? 'undeclared'
          : refusal(error)
            ? 'refused'
            : invalid(error)
              ? 'input'
              : 'error',
      error: errorMessage(error),
    }
  }
  const ms = Date.now() - started

  // The Nodes a step reached by reference carry no name: one more read gives them their values.
  const unnamed = drawing.unnamed().slice(0, NAMES_LIMIT)
  if (unnamed.length > 0) {
    try {
      const document = {
        query: QUERY,
        list: { nodes: unnamed.map((id) => ({ id })), select: 'value', limit: unnamed.length },
      }
      drawing.read(document, (await input.graph.query(document, options)) as Answer)
    } catch {
      // names are a comfort: the graph stands without them
    }
  }
  return { ok: true, graph: drawing.graph(reads, ms) }
}

/** How many Nodes of a Class, or Edges of a relationship, the instance holds, as one count. */
export async function countOf(
  graph: GraphClient,
  what: { readonly nodes?: readonly string[]; readonly edges?: readonly string[] },
  upTo: number,
  signal: AbortSignal,
): Promise<{ value: number; more: boolean }> {
  const count = what.edges ? { edges: what.edges } : { nodes: what.nodes ?? [] }
  const answer = (await graph.query({ query: QUERY, count, upTo }, { signal })) as {
    count?: unknown
    more?: unknown
  }
  if (typeof answer.count !== 'number')
    throw new TypeError('The Kernel answered a count with something else.')
  return { value: answer.count, more: answer.more === true }
}

/** The most Nodes one relationship gives around a Node. */
const AROUND_LIMIT = 50

/**
 * A Node and its neighbours, one read: each relationship the Schema lets it stand at, followed
 * one step from it, as a Query's `with` follows them.
 */
export async function aroundOf(
  graph: GraphClient,
  input: {
    readonly id: string
    readonly origin: string
    readonly steps: readonly { readonly via: string; readonly direction: 'outgoing' | 'incoming' }[]
  },
  signal: AbortSignal,
): Promise<LiveGraph> {
  let steps = [...input.steps]
  let reads = 0
  const started = Date.now()
  for (;;) {
    const withs = steps.map((step, index) => ({
      name: `step${index}`,
      via: [step.via],
      direction: step.direction,
      mode: 'optional',
      select: 'value',
      limit: AROUND_LIMIT,
    }))
    const document = {
      query: QUERY,
      list: {
        nodes: [{ id: input.id }],
        select: 'value',
        ...(withs.length > 0 ? { with: withs } : {}),
        limit: 1,
      },
    }
    reads += 1
    try {
      const drawing = new Drawing(input.origin)
      drawing.read(document, (await graph.query(document, { signal })) as Answer)
      return drawing.graph(reads, Date.now() - started)
    } catch (error) {
      // a relationship the instance does not declare yet: go around without it
      const step = /\/with\/(\d+)\/.*QUERY_CLASS/.exec(errorMessage(error))
      if (!step || signal.aborted) throw error
      steps = steps.filter((_, index) => index !== Number(step[1]))
    }
  }
}
