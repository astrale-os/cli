import type { QueryDirection } from '@astrale-os/sdk/query'

import type { KernelCommandOpts } from '../connection'
import type { CommandDefinition } from '../program/index'

import { expandSelfInPath, runKernelCommand, withSelfHint } from '../connection'
import { AstraleError } from '../errors'
import {
  classesOf,
  countInputs,
  countsOfAnswer,
  graphOfAnswer,
  prepareQuery,
  prepareQueryDocument,
  QUERY_V6_DEPRECATED,
  readQueryDocument,
  type QueryCommandInput,
} from '../graph/index'
import { readInputFile } from '../lib/input-file'
import { failInput } from '../lib/terminal/log'
import { isMachine, output } from '../lib/terminal/output'

type QueryOpts = KernelCommandOpts & {
  search?: string
  ast?: string
  file?: string
  class?: string[]
  edge?: string
  direction?: QueryDirection
  where?: string
  count?: boolean
  sort?: string
  limit?: string
  cursor?: string
}

/** Counts of several Classes sent at once. */
const COUNTED_AT_ONCE = 5

export async function queryCommand(sources: string[], opts: QueryOpts): Promise<void> {
  let input: QueryCommandInput
  try {
    const ast = await readAst(opts)
    input = {
      sources,
      ...(ast === undefined ? {} : { ast }),
      class: opts.class,
      search: opts.search,
      edge: opts.edge,
      direction: opts.direction,
      ...(opts.where === undefined ? {} : { where: parseJson(opts.where, '--where') }),
      ...(opts.count === true ? { count: true } : {}),
      ...(opts.sort === undefined ? {} : { sort: opts.sort }),
      limit: opts.limit,
      cursor: opts.cursor,
    }
  } catch (error) {
    failInput(error, opts)
  }

  let request
  let prepared
  let counted
  try {
    counted = countInputs(input)?.map((one) => ({
      class: one.class,
      document: prepareQueryDocument(one)!.document,
    }))
    if (counted === undefined) request = prepareQueryDocument(input)
    if (counted === undefined && request === undefined) prepared = prepareQuery(input)
  } catch (error) {
    failInput(error, opts)
  }

  if (counted !== undefined) {
    const each = counted
    return runKernelCommand({
      opts,
      label: 'Query',
      credential: { principal: 'caller' },
      fn: async (context) => {
        const counts: unknown[] = []
        for (let start = 0; start < each.length; start += COUNTED_AT_ONCE) {
          counts.push(
            ...(await Promise.all(
              each.slice(start, start + COUNTED_AT_ONCE).map((one) =>
                withEdgeClassHint(
                  async () => ({
                    class: one.class,
                    ...((await context.graph.query(one.document)) as object),
                  }),
                  one.class,
                ),
              ),
            )),
          )
        }
        return { kind: 'count', counts }
      },
      format: (answer, format) => output(answer, format),
    })
  }

  if (request !== undefined) {
    const document = request
    return runKernelCommand({
      opts,
      label: 'Query',
      // A graph command acts as the user on every target, the Admin's included: no Domain bounds it.
      credential: { principal: 'caller' },
      fn: async (context) => {
        const expanded = await Promise.all(
          sources.map((source) => expandSelfInPath(source, context)),
        )
        const meta = expanded.find((entry) => entry.meta !== undefined)?.meta
        const resolved =
          meta === undefined
            ? document
            : prepareQueryDocument({ ...input, sources: expanded.map(({ path }) => path) })!
        return withEdgeClassHint(
          () =>
            withSelfHint(
              () =>
                readQueryDocument(resolved.document, input, (sent) =>
                  context.graph.query(sent, { paging: resolved.paging }),
                ),
              meta,
            ),
          classesOf(input).length === 1 ? classesOf(input)[0] : undefined,
        )
      },
      format: (answer, format) => {
        const shown = !document.authored
          ? answer
          : input.count === true
            ? countsOfAnswer(answer)
            : graphOfAnswer(answer)
        output(shown, format)
        const next = (shown as { page?: { next?: string } } | undefined)?.page?.next
        if (next && !isMachine(format)) process.stderr.write(`  cursor: ${next}\n`)
      },
    })
  }

  process.stderr.write(`Warning: ${QUERY_V6_DEPRECATED}\n`)
  const legacy = prepared!
  await runKernelCommand({
    opts,
    label: 'Query',
    credential: { principal: 'caller' },
    fn: (context) => context.graph.query(legacy.ast, { page: legacy.page }),
    format: (response, format) => {
      output(
        response.page.next === undefined
          ? { ...response.result, deprecated: QUERY_V6_DEPRECATED }
          : {
              ...response.result,
              page: { next: response.page.next },
              deprecated: QUERY_V6_DEPRECATED,
            },
        format,
      )
      if (response.page.next && !isMachine(format)) {
        process.stderr.write(`  cursor: ${response.page.next}\n`)
      }
    },
  })
}

async function readAst(opts: QueryOpts): Promise<unknown | undefined> {
  if (opts.ast !== undefined && opts.file !== undefined) {
    throw new TypeError('--ast and --file are mutually exclusive')
  }
  if (opts.ast !== undefined) return parseJson(opts.ast, '--ast')
  if (opts.file === undefined) return undefined
  return parseJson(await readInputFile(opts.file, `--file ${opts.file}`), opts.file)
}

function parseJson(raw: string, source: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    throw new TypeError(`${source} must contain valid JSON`)
  }
}

/** `--class` names an Edge Class: its Edges are read from a Node with `--edge`. */
async function withEdgeClassHint<T>(action: () => Promise<T>, classPath?: string): Promise<T> {
  try {
    return await action()
  } catch (error) {
    const code = (error as { code?: unknown } | undefined)?.code
    if (code !== 'QUERY_DEFINITION_NOT_NODE' || classPath === undefined) throw error
    throw new AstraleError(
      code,
      error instanceof Error && error.message.trim()
        ? error.message
        : `${classPath} is not a Node Class.`,
      `${classPath} is an Edge Class: read its Edges from a Node, astrale query @<node> --edge ${classPath}.`,
      { cause: error },
    )
  }
}

export default {
  name: 'query',
  description: 'Read the graph (Query v7): select, filter, search, follow Edges, count',
  afterHelpText: `
Behavior:
  Every read is Query v7. Positional Paths (@id, a Class Path, any Path) and
  --class select Nodes; --where keeps those whose Properties match, named by
  their whole key: {"<origin>:class.<Name>.property.<name>": value} equals,
  an array is one of, or any v7 condition ({"op": ...}). --edge follows one
  Edge Class from each selected Node (--direction defaults to outgoing) and
  shows the Edges, so you see which Node links to which. --count counts the
  selected Nodes ({ count, more }, up to 10,000); with several --class it counts
  each ({ kind: "count", counts }), and with --edge it lists the selected Nodes
  with how many Nodes the Edge links to each ({ kind: "count", nodes, page }).
  --sort orders the Nodes by one Property, :desc for the latest or largest
  first; Nodes without a value come last. Machine output of these
  options is { kind: "graph", graph: { nodes, edges }, page }: pass page.next
  through --cursor for the next page, page.linked[<id>] for more Nodes linked
  to one selected Node.

  --search lists the Nodes whose standard name and description together hold,
  for each word of the text, a word starting with it, ignoring case and
  accents. Names starting with the text rank first, then names holding every
  word, then every other match. Sources or --class restrict the search.

  --ast and --file accept a whole v7 document ("query": "astrale.query/7"),
  answered as the Kernel sends it: a list with complete=false carries
  list.cursor, even when it is empty; pass it back through --cursor. A
  canonical astrale.graph.query/v6 document is still read, but Query v6 is
  deprecated: a warning goes to stderr and machine output carries
  "deprecated".

Examples:
  $ astrale query --search "elo mar" --limit 20
  $ astrale query /:notes.example.dev:class.Note --limit 50
  $ astrale query --class /:notes.example.dev:class.Note --limit 50
  $ astrale query --class /:issues.astrale.ai:class.Issue --where '{"issues.astrale.ai:class.Issue.property.reference":"PRD-114"}'
  $ astrale query --class /:issues.astrale.ai:class.Issue --count
  $ astrale query --class /:notes.example.dev:class.Note --class /:notes.example.dev:class.Tag --count
  $ astrale query --class /:notes.example.dev:class.Note --edge /:notes.example.dev:class.references --direction incoming --count
  $ astrale query --class /:issues.astrale.ai:class.Issue --sort kernel.astrale.ai:class.Timestamped.property.createdAt:desc --limit 10
  $ astrale query @a @b --edge /:notes.example.dev:class.references --direction outgoing --limit 25
  $ astrale query --file query.v7.json --cursor "$CURSOR"
`,
  arguments: [{ name: 'sources...', description: 'Canonical source Paths', required: false }],
  options: [
    {
      flags: '--search <text>',
      description: 'Search names and descriptions by word prefix, with name matches first',
    },
    { flags: '--ast <json>', description: 'Query v7 JSON document (V6: deprecated)' },
    {
      flags: '-f, --file <path>',
      description: 'Read a Query v7 document from a file (V6: deprecated)',
    },
    {
      flags: '--class <path>',
      description: 'Select Nodes satisfying one exact Class (repeatable)',
      repeatable: true,
    },
    {
      flags: '--where <json>',
      description: 'Keep Nodes whose Properties (whole keys) match, or a v7 condition',
    },
    { flags: '--edge <class>', description: 'Follow one exact Edge Class, with its Edges' },
    {
      flags: '--direction <direction>',
      description: 'Edge direction (requires --edge)',
      choices: ['outgoing', 'incoming', 'incident'],
    },
    { flags: '--count', description: 'Count the selected Nodes, or the linked ones with --edge' },
    {
      flags: '--sort <property>',
      description: 'Order by one Property (whole key), ascending unless it ends with :desc',
    },
    { flags: '--limit <n>', description: 'Nodes per page, and per linked list (default: 100)' },
    { flags: '--cursor <token>', description: 'Resume one live query scope' },
  ],
  action: async (sources, opts) => {
    await queryCommand((sources as string[] | undefined) ?? [], opts as QueryOpts)
  },
} satisfies CommandDefinition
