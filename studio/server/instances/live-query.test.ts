/** What Live hands to the code it runs as root reads, and nothing else leaves the server. */
import { expect, test } from 'bun:test'

import { aroundOf, type GraphClient, readOnlyGraph } from './live-query'

function recording(answer: (document: unknown) => unknown = () => ({})) {
  const sent: unknown[] = []
  const graph: GraphClient & { mutate: () => Promise<void> } = {
    query: async (document) => {
      sent.push(document)
      return answer(document)
    },
    mutate: async () => {
      throw new Error('never reached')
    },
  }
  return { graph, sent }
}

test('only a Query of astrale.query/7 passes the read-only graph', async () => {
  const { graph, sent } = recording()
  const reading = readOnlyGraph(graph)
  const list = { query: 'astrale.query/7', list: { nodes: [{ id: 'n1' }] } }
  await reading.query(list)
  for (const refused of [
    // a mutation, in any shape the client takes one
    { mutation: 'astrale.mutation/1', create: [] },
    { op: 'create', node: {} },
    // the legacy Query form, and another protocol's
    { type: 'query', source: { nodes: [] } },
    { query: 'astrale.query/6', list: {} },
    null,
    'astrale.query/7',
  ])
    await expect(reading.query(refused)).rejects.toThrow(
      'Live only reads: a Query of astrale.query/7.',
    )
  expect(sent).toEqual([list])
  // the narrowed client carries nothing but its query
  expect(Object.keys(reading)).toEqual(['query'])
  expect(Object.isFrozen(reading)).toBe(true)
})

test('a Node and its neighbours: a step the instance does not declare is gone around', async () => {
  const { graph, sent } = recording((document) => {
    const steps = (document as { list: { with?: { via: string[] }[] } }).list.with ?? []
    if (steps.some((step) => step.via[0] === 'test.example:class.unknown'))
      throw new Error('/list/with/1/via/0 QUERY_CLASS: not declared')
    return {
      list: {
        items: [{ fact: 'n1', class: 'test.example:class.Task', branches: {} }],
      },
      facts: [{ fact: 'n1', values: { title: 'One' } }],
    }
  })
  const around = await aroundOf(
    graph,
    {
      id: 'n1',
      origin: 'test.example',
      steps: [
        { via: 'test.example:class.assigned', direction: 'outgoing' },
        { via: 'test.example:class.unknown', direction: 'incoming' },
      ],
    },
    new AbortController().signal,
  )
  expect(around.nodes).toEqual([{ path: 'n1', className: 'Task', data: { title: 'One' } }])
  expect(around.reads).toBe(2)
  expect(sent).toHaveLength(2)
  expect(
    sent.every((document) => (document as { query: string }).query === 'astrale.query/7'),
  ).toBe(true)
})
