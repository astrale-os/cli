import { defineLaw } from '@astrale-os/spec/authoring'

export const CLI_GRAPH_QUERY_V7 = defineLaw({
  id: 'CLI-GRAPH-QUERY-V7',
  statement:
    'CLI query options become exactly one Query v7 document with explicit finite page sizes: sources, --class, --search and --where select one list, --edge adds one optional linked Branch whose Edges the graph form shows, --sort orders it by one Property, --count counts without a page, per Class when several are named and per selected Node with --edge, and a v7 document is admitted alone and unchanged.',
  tests: [
    { file: '__tests__/query.test.ts', id: 'TEST-CLI-GRAPH-AUTHORS-QUERY-V7' },
    { file: '__tests__/query.test.ts', id: 'TEST-CLI-GRAPH-COUNTS-QUERY-V7' },
    { file: '__tests__/query.test.ts', id: 'TEST-CLI-GRAPH-COUNTS-LINKS-AND-CLASSES' },
    { file: '__tests__/query.test.ts', id: 'TEST-CLI-GRAPH-SORTS-QUERY-V7' },
    { file: '__tests__/query.test.ts', id: 'TEST-CLI-GRAPH-CONTINUES-LINKED-NODES' },
    { file: '__tests__/query.test.ts', id: 'TEST-CLI-GRAPH-SHOWS-QUERY-V7-GRAPH' },
  ],
})

/** Deprecated: the command reads only a V6 document through it. */
export const CLI_GRAPH_QUERY_V6 = defineLaw({
  id: 'CLI-GRAPH-QUERY-V6',
  statement:
    'Deprecated legacy: CLI query input becomes exactly one canonical Query V6 document with an explicit finite limit; --class authors one exact Class source, a canonical Query V6 document is admitted unchanged, and legacy versions or unsupported selector combinations fail before a Graph call.',
  tests: [
    { file: '__tests__/query.test.ts', id: 'TEST-CLI-GRAPH-AUTHORS-QUERY-V6' },
    { file: '__tests__/query.test.ts', id: 'TEST-CLI-GRAPH-AUTHORS-CLASS-QUERY' },
    { file: '__tests__/query.test.ts', id: 'TEST-CLI-GRAPH-ADMITS-QUERY-V6-DOCUMENT' },
    { file: '__tests__/query.test.ts', id: 'TEST-CLI-GRAPH-REJECTS-LEGACY-QUERY' },
  ],
})

export const CLI_GRAPH_MUTATION_V3 = defineLaw({
  id: 'CLI-GRAPH-MUTATION-V3',
  statement:
    'CLI mutation input is admitted as canonical Mutation V3 or its exact authoring input; input that names no operations never reaches GraphApi.mutate.',
  tests: [
    { file: '__tests__/mutation.test.ts', id: 'TEST-CLI-GRAPH-ADMITS-MUTATION-V3' },
    { file: '__tests__/mutation.test.ts', id: 'TEST-CLI-GRAPH-REJECTS-UNAUTHORED-MUTATION' },
  ],
})
