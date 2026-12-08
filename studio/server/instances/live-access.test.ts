/**
 * Live Access's reads: each a bounded Query, or one batch of Policy checks, through the reader's own
 * session; what is malformed is refused before the instance is asked.
 */
import { expect, test } from 'bun:test'

import type { GraphClient } from './live-query'

import { CHECKS_LIMIT, PATHS_LIMIT, SEEN_LIMIT } from '../../shared/contracts/live'
import { canOf, pathsOf, REACH_STEPS, REACH_UP_TO, reachOf, seenOf, stepsOf } from './live-access'

const signal = new AbortController().signal

function recording(answer: (document: any) => unknown) {
  const sent: { document: any; options: any }[] = []
  const graph: GraphClient = {
    query: async (document, options) => {
      sent.push({ document, options })
      return answer(document)
    },
  }
  return { graph, sent }
}

test('seen: one Query of the Nodes asked, each once, and what of each is withheld', async () => {
  const { graph, sent } = recording(() => ({
    list: {
      items: [
        { fact: 'n1', class: 'desk:class.Ticket' },
        { fact: 'n2', class: 'desk:class.Ticket' },
        // an item without its Class is no Node read
        { fact: 'n3' },
      ],
      complete: true,
    },
    facts: [
      { fact: 'n1', values: { title: 'Printer' }, withheld: [] },
      { fact: 'n2', values: { title: 'Badge' }, withheld: ['email'] },
    ],
  }))
  const seen = await seenOf(graph, { ids: ['n1', 'n2', 'n1', 'n3', '', 4], values: true }, signal)
  expect(sent).toEqual([
    {
      document: {
        query: 'astrale.query/7',
        list: { nodes: [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }], select: 'value' },
      },
      options: { paging: { sizes: [{ at: [], size: 3 }] }, signal },
    },
  ])
  // the Node it may not read is absent: refused, not an error
  expect(seen).toEqual({
    nodes: {
      n1: { withheld: [], values: { title: 'Printer' } },
      n2: { withheld: ['email'], values: { title: 'Badge' } },
    },
    complete: true,
  })
  // values only when asked
  expect((await seenOf(graph, { ids: ['n1'] }, signal)).nodes.n1).toEqual({ withheld: [] })
})

test('seen asks a bounded few, and nothing when given none', async () => {
  const { graph, sent } = recording(() => ({ list: { items: [], complete: true } }))
  expect(await seenOf(graph, { ids: 'n1' }, signal)).toEqual({ nodes: {}, complete: true })
  expect(sent).toEqual([])
  // those past the bound are not asked: the answer is not whole, so they are not called refused
  const ids = Array.from({ length: SEEN_LIMIT + 5 }, (_, index) => `n${index}`)
  expect((await seenOf(graph, { ids }, signal)).complete).toBe(false)
  expect(sent[0]!.document.list.nodes).toHaveLength(SEEN_LIMIT)
  expect((await seenOf(graph, { ids: ids.slice(0, SEEN_LIMIT) }, signal)).complete).toBe(true)
})

test('reach: one Query counting along each step, up to a bound', async () => {
  const { graph, sent } = recording(() => ({
    list: {
      items: [{ branches: { s0: { count: 4, more: false }, s1: { count: 1000, more: true } } }],
    },
  }))
  const steps = stepsOf([
    { via: 'desk_holds_ticket', direction: 'incoming' },
    { via: 'ticket_handled_by', direction: 'outgoing' },
    { via: 'nowhere', direction: 'sideways' },
    null,
  ])
  expect(await reachOf(graph, { id: 'n1', steps }, signal)).toEqual([
    { value: 4, more: false },
    { value: 1000, more: true },
  ])
  expect(sent[0]!.document).toEqual({
    query: 'astrale.query/7',
    list: {
      nodes: [{ id: 'n1' }],
      select: 'reference',
      with: [
        {
          name: 's0',
          via: ['desk_holds_ticket'],
          direction: 'incoming',
          mode: 'count',
          upTo: REACH_UP_TO,
        },
        {
          name: 's1',
          via: ['ticket_handled_by'],
          direction: 'outgoing',
          mode: 'count',
          upTo: REACH_UP_TO,
        },
      ],
    },
  })
  expect(sent[0]!.options.paging).toEqual({ sizes: [{ at: [], size: 1 }] })
  expect(
    stepsOf(Array.from({ length: 40 }, () => ({ via: 'e', direction: 'outgoing' }))),
  ).toHaveLength(REACH_STEPS)
})

test('reach leaves out a relationship the instance does not declare, and is null for a Node it cannot read', async () => {
  let asked = 0
  const { graph, sent } = recording((document) => {
    asked += 1
    const names = (document.list.with ?? []).map((branch: { name: string }) => branch.name)
    if (names.includes('s1')) {
      const at = names.indexOf('s1')
      throw new Error(
        `Unknown Class at /list/with/${at}/via/0 (QUERY_CLASS): Use a Class the schema declares.`,
      )
    }
    return {
      list: {
        items: [{ branches: { s0: { count: 2, more: false }, s2: { count: 0, more: false } } }],
      },
    }
  })
  const steps = stepsOf([
    { via: 'kept', direction: 'outgoing' },
    { via: 'gone', direction: 'outgoing' },
    { via: 'empty', direction: 'incoming' },
  ])
  expect(await reachOf(graph, { id: 'n1', steps }, signal)).toEqual([
    { value: 2, more: false },
    null,
    { value: 0, more: false },
  ])
  expect(asked).toBe(2)
  expect(sent[1]!.document.list.with.map((branch: { name: string }) => branch.name)).toEqual([
    's0',
    's2',
  ])

  const hidden = recording(() => ({ list: { items: [] } }))
  expect(await reachOf(hidden.graph, { id: 'n1', steps }, signal)).toBeNull()
  // any other failure is the instance's, and is said
  const failing = recording(() => {
    throw new Error('unavailable')
  })
  await expect(reachOf(failing.graph, { id: 'n1', steps }, signal)).rejects.toThrow('unavailable')
  // a refusal naming a step it was not asked is said at once, never asked again
  const astray = recording(() => {
    throw new Error(
      'Unknown Class at /list/with/7/via/0 (QUERY_CLASS): Use a Class the schema declares.',
    )
  })
  await expect(reachOf(astray.graph, { id: 'n1', steps }, signal)).rejects.toThrow('QUERY_CLASS')
  expect(astray.sent).toHaveLength(1)
})

test('can: one batch of well-formed checks, decided as the reader, and nothing more', async () => {
  const decided: unknown[][] = []
  const can = async (checks: readonly unknown[]) => {
    decided.push([...checks])
    return checks.map((_, index) => index % 2 === 0)
  }
  const policy = { origin: 'desk', kind: 'policy', name: 'Staff', extra: true }
  const answers = await canOf(
    can,
    {
      checks: [
        { policy, object: 'n1' },
        { policy, object: { origin: 'desk', kind: 'class', name: 'Desk', more: 1 } },
        { policy, input: { from: 'n1', to: { origin: 'desk', kind: 'class', name: 'Desk' } } },
      ],
    },
    signal,
  )
  expect(answers).toEqual([true, false, true])
  const coordinate = { origin: 'desk', kind: 'policy', name: 'Staff' }
  expect(decided).toEqual([
    [
      { policy: coordinate, object: 'n1' },
      { policy: coordinate, object: { origin: 'desk', kind: 'class', name: 'Desk' } },
      {
        policy: coordinate,
        input: { from: 'n1', to: { origin: 'desk', kind: 'class', name: 'Desk' } },
      },
    ],
  ])
  for (const malformed of [
    { policy: { ...coordinate, kind: 'class' }, object: 'n1' },
    { policy: coordinate, object: '' },
    { policy: coordinate },
    { policy: coordinate, input: { to: 3 } },
    { object: 'n1' },
    'Staff',
  ])
    await expect(canOf(can, { checks: [malformed] }, signal)).rejects.toThrow(
      'A Policy check names a Policy, and a Node or Definition to check it on.',
    )
  await expect(
    canOf(
      can,
      { checks: Array.from({ length: CHECKS_LIMIT + 1 }, () => ({ policy, object: 'n1' })) },
      signal,
    ),
  ).rejects.toThrow(`At most ${CHECKS_LIMIT} Policy checks`)
  expect(decided).toHaveLength(1)
})

test('paths: the Node each core path names, one Query each; one not found, or refused, is left out', async () => {
  const { graph, sent } = recording((document) => {
    const [{ path }] = document.list.nodes
    if (path === '/:crm:core.missing') throw new Error('Not found')
    return { list: { items: path === '/:crm:core.agent' ? [{ fact: 'agent-1' }] : [] } }
  })
  const paths = await pathsOf(
    graph,
    { paths: ['/:crm:core.agent', '/:crm:core.hidden', '/:crm:core.missing', 'agent', 7] },
    signal,
  )
  expect(paths).toEqual({ '/:crm:core.agent': 'agent-1' })
  // only what reads as a path is asked, each alone
  expect(sent.map((one) => one.document.list.nodes)).toEqual([
    [{ path: '/:crm:core.agent' }],
    [{ path: '/:crm:core.hidden' }],
    [{ path: '/:crm:core.missing' }],
  ])
  expect(sent[0]!.options.paging).toEqual({ sizes: [{ at: [], size: 1 }] })

  // a bounded few
  const many = Array.from({ length: PATHS_LIMIT + 5 }, (_, index) => `/:crm:core.n${index}`)
  const bounded = recording(() => ({ list: { items: [] } }))
  await pathsOf(bounded.graph, { paths: many }, signal)
  expect(bounded.sent).toHaveLength(PATHS_LIMIT)
})
