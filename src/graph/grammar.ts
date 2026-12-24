/**
 * The Query v7 document for whoever writes one: the wire grammar of `@astrale-os/kernel-core`
 * (`graph/query/wire/model.ts`), in the shape of its types. `astrale query --help` prints it. The
 * MCP server's `query` tool holds the same text (mcp/src/graph/grammar.ts): change both.
 */
export const QUERY_V7_GRAMMAR = [
  'Document: `{ "query": "astrale.query/7", "list": List }`, or `"exists": Range`, or `"count": Range, "upTo": n` (`n` at most 10,000).',
  'List: `{ nodes: [Term], where?: Where, orderBy?: [Key], select?: "value" | "reference", with?: [Branch], limit?: n }`; or `{ edges: ["<Edge Class key>"], ..., select?: { edge?, source?, target? } }` to list Edges, each end with its values when it is `"value"`. Range: `{ nodes | edges, where? }`.',
  'Term, several of them add up: `"origin:class.Name"` (no `/:`), `{ "id": "<Node id>" }` (no `@`) or `{ "path": "/:..." }`; `{ "path": "@self" }` is your own identity.',
  'Branch, linked Nodes of each item: `{ name, via: ["<Edge Class key>"], direction: "outgoing" | "incoming" | "incident", node?: Where, edge?: Where, mode: "optional" | "required", select?, selectEdge?, orderBy?, limit?, with?: [Branch] }`; to count them, `mode: "count", upTo: n` without select, orderBy, limit or with (`upTo` times the items of the page, summed over the counts, stays within 1,000,000).',
  'Where: `{ op: "and" | "or", operands: [Where] }`, `{ op: "not", operand: Where }`, `{ op: "eq", property, value }`, `{ op: "in", property, values }`, `{ op: "range", property, gt | gte, lt | lte }` (an instant is written `"2026-01-31T00:00:00.000Z"`), `{ op: "startsWith", property, prefix }`, `{ op: "present", property, present: true | false }`, `{ op: "search", properties, text }`, `{ op: "id", ids: ["<Node id>"] }` (`"@self"` for you), `{ op: "is", class }`; on linked Nodes `{ op: "exists", via: ["<Edge Class key>"], direction, node?: Where, atLeast?: n }`; in a list of Edges `{ op: "source" | "target", operand: Where }` on an end.',
  'Key: `{ property, direction: "asc" | "desc", missing: "first" | "last", on?: "node" | "edge" }`; `missing` is required, and in a Branch `on: "node"` orders by the linked Node. Best text matches first: `{ property, relevance: "<text>", missing: "last" }`.',
].join('\n')

const PROPERTY = {
  status: 'shop.example:class.Order.property.status',
  createdAt: 'kernel.astrale.ai:class.Timestamped.property.createdAt',
  name: 'kernel.astrale.ai:class.Named.property.name',
  description: 'kernel.astrale.ai:class.Descriptable.property.description',
}

/** Documents a model copies from, the plainest first. */
export const QUERY_V7_EXAMPLES = {
  'every customer': {
    query: 'astrale.query/7',
    list: { nodes: ['shop.example:class.Customer'], select: 'value' },
  },
  'how many orders are open': {
    query: 'astrale.query/7',
    count: {
      nodes: ['shop.example:class.Order'],
      where: { op: 'eq', property: PROPERTY.status, value: 'open' },
    },
    upTo: 10_000,
  },
  'anything whose name or description holds "acme"': {
    query: 'astrale.query/7',
    list: {
      nodes: ['kernel.astrale.ai:class.Named', 'kernel.astrale.ai:class.Descriptable'],
      where: { op: 'search', properties: [PROPERTY.name, PROPERTY.description], text: 'acme' },
      orderBy: [{ property: PROPERTY.name, relevance: 'acme', missing: 'last' }],
      select: 'value',
    },
  },
  'one order with its customer and its lines': {
    query: 'astrale.query/7',
    list: {
      nodes: [{ id: '0192f0c1-0000-7000-8000-000000000001' }],
      select: 'value',
      with: [
        {
          name: 'customer',
          via: ['shop.example:class.ordered_by'],
          direction: 'outgoing',
          mode: 'optional',
          select: 'value',
        },
        {
          name: 'lines',
          via: ['shop.example:class.line_of'],
          direction: 'incoming',
          mode: 'optional',
          select: 'value',
        },
      ],
    },
  },
  'the 5 latest open orders of the customer named Acme': {
    query: 'astrale.query/7',
    list: {
      nodes: ['shop.example:class.Order'],
      where: {
        op: 'and',
        operands: [
          { op: 'eq', property: PROPERTY.status, value: 'open' },
          {
            op: 'exists',
            via: ['shop.example:class.ordered_by'],
            direction: 'outgoing',
            node: { op: 'eq', property: PROPERTY.name, value: 'Acme' },
          },
        ],
      },
      orderBy: [{ property: PROPERTY.createdAt, direction: 'desc', missing: 'last' }],
      select: 'value',
      limit: 5,
    },
  },
  'open orders counted per customer': {
    query: 'astrale.query/7',
    list: {
      nodes: ['shop.example:class.Customer'],
      select: 'value',
      with: [
        {
          name: 'open',
          via: ['shop.example:class.ordered_by'],
          direction: 'incoming',
          node: { op: 'eq', property: PROPERTY.status, value: 'open' },
          mode: 'count',
          upTo: 10_000,
        },
      ],
    },
  },
} as const
