import { defineLaw } from '@astrale-os/spec/authoring'

export const CLI_GRAPH_QUERY_V7 = defineLaw({
  id: 'CLI-GRAPH-QUERY-V7',
  statement:
    'A CLI query is exactly one Query v7 document, sent unchanged but for @self, with an explicit finite page size for each list that writes no limit; a count or an exists takes no page.',
  tests: [
    { file: '__tests__/query.test.ts', id: 'TEST-CLI-GRAPH-ADMITS-QUERY-V7' },
    { file: '__tests__/query.test.ts', id: 'TEST-CLI-GRAPH-COUNTS-QUERY-V7' },
  ],
})

/** Deprecated: the command reads only a V6 document through it. */
export const CLI_GRAPH_QUERY_V6 = defineLaw({
  id: 'CLI-GRAPH-QUERY-V6',
  statement:
    'Deprecated legacy: a canonical Query V6 document is admitted unchanged with an explicit finite limit, and any other version fails before a Graph call.',
  tests: [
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
