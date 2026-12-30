import { expect, test } from 'bun:test'

import { readHosts } from '../admin/hosts'

test('lists every live Host by name, with the release it runs', async () => {
  const host = (id: string, name: string, state: string, label?: string) => ({
    fact: id,
    values: {
      'kernel.astrale.ai:class.Named.property.name': name,
      'admin.astrale.ai:class.Host.property.state': state,
      ...(label && { 'admin.astrale.ai:class.Host.property.label': label }),
    },
  })
  const item = (fact: string, ...running: string[]) => ({
    fact,
    branches: { release: { items: running.map((release) => ({ fact: release, branches: {} })) } },
  })
  const answer = {
    facts: [
      host('h1', 'two', 'ready'),
      host('h2', 'gone', 'destroyed'),
      host('h3', 'zzz', 'provisioning', 'One'),
      { fact: 'r', values: { 'admin.astrale.ai:class.Release.property.version': '1.0.0-beta.92' } },
    ],
    list: { items: [item('h1', 'r'), item('h2', 'r'), item('h3')], complete: true },
  }
  expect(await readHosts({ query: async () => answer } as never)).toEqual([
    { id: '@h3', name: 'One', state: 'provisioning', release: undefined },
    { id: '@h1', name: 'two', state: 'ready', release: '1.0.0-beta.92' },
  ])
})
