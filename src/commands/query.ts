import type { KernelCommandOpts } from '../connection'
import type { CommandDefinition } from '../program/index'

import { expandSelfInDocument, runKernelCommand } from '../connection'
import {
  prepareQuery,
  prepareQueryDocument,
  QUERY_V6_DEPRECATED,
  QUERY_V7_EXAMPLES,
  QUERY_V7_GRAMMAR,
  type QueryCommandInput,
} from '../graph/index'
import { readInputFile } from '../lib/input-file'
import { failInput } from '../lib/terminal/log'
import { isMachine, output } from '../lib/terminal/output'

type QueryOpts = KernelCommandOpts & {
  ast?: string
  file?: string
  limit?: string
  cursor?: string
  uncertified?: boolean
}

/** The Client sends it from SDK 0.6.0-beta.119 on; the types of an earlier one do not name it. */
const ACCEPT_UNCERTIFIED = { uncertified: 'accept' } as const

/** Said on stderr when the Kernel marks its answer `certification: "uncertified"`. */
const NOT_CERTIFIED =
  'this answer is not certified: no validation covers the data of this Instance, which may break its active schema.'

export async function queryCommand(opts: QueryOpts): Promise<void> {
  let input: QueryCommandInput
  let request
  let prepared
  try {
    input = {
      document: await readDocument(opts),
      limit: opts.limit,
      cursor: opts.cursor,
      uncertified: opts.uncertified,
    }
    request = prepareQueryDocument(input)
    if (request === undefined) prepared = prepareQuery(input)
  } catch (error) {
    failInput(error, opts)
  }

  if (request !== undefined) {
    const { document, paging } = request
    return runKernelCommand({
      opts,
      label: 'Query',
      reads: true,
      // A graph command acts as the user on every target, the Admin's included: no Domain bounds it.
      credential: { principal: 'caller' },
      fn: async (context) =>
        context.graph.query(await expandSelfInDocument(document, context), {
          paging,
          ...(opts.uncertified ? ACCEPT_UNCERTIFIED : {}),
        }),
      format: (answer, format) => {
        output(answer, format)
        if ('certification' in answer) process.stderr.write(`Warning: ${NOT_CERTIFIED}\n`)
        const next = 'list' in answer && !answer.list.complete ? answer.list.cursor : undefined
        showCursor(next, format)
      },
    })
  }

  process.stderr.write(`Warning: ${QUERY_V6_DEPRECATED}\n`)
  const legacy = prepared!
  await runKernelCommand({
    opts,
    label: 'Query',
    reads: true,
    credential: { principal: 'caller' },
    fn: (context) => context.graph.query(legacy.ast, { page: legacy.page }),
    format: (response, format) => {
      const { next } = response.page
      output(
        {
          ...response.result,
          ...(next === undefined ? {} : { page: { next } }),
          deprecated: QUERY_V6_DEPRECATED,
        },
        format,
      )
      showCursor(next, format)
    },
  })
}

function showCursor(next: string | undefined, format: Parameters<typeof isMachine>[0]): void {
  if (next && !isMachine(format)) process.stderr.write(`  cursor: ${next}\n`)
}

async function readDocument(opts: QueryOpts): Promise<unknown> {
  if (opts.ast !== undefined && opts.file !== undefined) {
    throw new TypeError('--ast and --file are mutually exclusive')
  }
  if (opts.ast !== undefined) return parseJson(opts.ast, '--ast')
  if (opts.file !== undefined)
    return parseJson(await readInputFile(opts.file, `--file ${opts.file}`), opts.file)
  throw new TypeError(
    'query takes one Query v7 document, in --ast or --file: astrale query --help shows its grammar',
  )
}

function parseJson(raw: string, source: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    throw new TypeError(`${source} must contain valid JSON`)
  }
}

const indented = (text: string) => text.replaceAll(/^/gm, '  ')

export default {
  name: 'query',
  description: 'Read the graph with one Query v7 document: list, filter, search, follow, count',
  afterHelpText: `
Behavior:
  A query is one JSON document ("query": "astrale.query/7"), in --ast or
  --file. Ask the whole question in one document (conditions on linked Nodes,
  several Branches, a count per Node) instead of reading pages and filtering
  them yourself. astrale introspect gives the names of Classes and Properties.

  The Kernel's answer comes as is. A list answers { list, facts }: list.items
  holds each Node in order, with its branches: "fact" is its id, @<fact> for get
  and call. facts holds the values of each Node read with "select": "value".
  list.complete=false comes with
  list.cursor, even when the page is empty: pass it through --cursor with the
  same document. A count answers { count, more }, an exists { exists }.

  In a maintenance session (INSTANCE_MAINTENANCE, where only root reads) and
  after a break-glass release (INSTANCE_UNCERTIFIED), no validation covers the
  data, so the Kernel refuses a query. --uncertified accepts such an answer: it
  carries "certification": "uncertified", a warning goes to stderr, and its
  values may break the active schema. Pass it again with --cursor. It changes
  nothing on a validated Instance and gives no right. A Host before
  1.0.0-beta.78 cannot read it.

  A canonical astrale.graph.query/v6 document is still read, but Query v6 is
  deprecated: a warning goes to stderr and machine output carries "deprecated".

Grammar:
${indented(QUERY_V7_GRAMMAR)}

Examples:
${Object.entries(QUERY_V7_EXAMPLES)
  .map(
    ([question, document]) =>
      `  # ${question}\n  $ astrale query --ast '${JSON.stringify(document)}'`,
  )
  .join('\n')}
  # the next page of a document kept in a file
  $ astrale query --file query.v7.json --cursor "$CURSOR"
`,
  options: [
    { flags: '--ast <json>', description: 'The Query v7 document' },
    { flags: '-f, --file <path>', description: 'Read the Query v7 document from a file' },
    {
      flags: '--limit <n>',
      description: 'Page size of each list of the document that writes no limit (default: 100)',
    },
    { flags: '--cursor <token>', description: 'The list.cursor of the previous page' },
    {
      flags: '--uncertified',
      description:
        'Accept an answer no validation covers (maintenance session, break-glass release)',
    },
  ],
  action: async (opts) => {
    await queryCommand(opts as QueryOpts)
  },
} satisfies CommandDefinition
