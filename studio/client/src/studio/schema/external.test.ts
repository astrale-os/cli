import { expect, test } from 'bun:test'

import { bundle, classRef, edgeClass, importClass, nodeClass } from './__tests__/fixture'
import { externalDomains } from './external'

test('a relationship to an imported Class lists it connected, by its exact identity', () => {
  const remote = classRef('remote.example.dev', 'Remote')
  const fixture = bundle({
    User: nodeClass('User'),
    assigned_to: edgeClass('assigned_to', [
      {
        name: 'user',
        types: ['User'],
        refs: [classRef('local.example.dev', 'User')],
        cardinality: { min: 1, max: 1 },
      },
      {
        name: 'target',
        types: ['Remote'],
        refs: [remote],
        cardinality: { min: 0, max: null },
      },
    ]),
  })
  importClass(fixture, remote, nodeClass('Remote', { origin: remote.origin, ref: remote }))

  expect(externalDomains(fixture)).toEqual([
    {
      origin: 'remote.example.dev',
      kind: 'external',
      members: [{ name: 'Remote', ref: remote, connected: true }],
    },
  ])
})

test('lists an imported Class nothing links as unconnected, and an imported edge not at all', () => {
  const settings = classRef('config.example.dev', 'Settings')
  const link = classRef('rel.example.dev', 'links_to')
  const fixture = bundle({
    User: nodeClass('User'),
    // a relationship whose ends are both another domain's connects none of this one's Classes
    mirrors: edgeClass('mirrors', [
      { name: 'one', types: ['Settings'], refs: [settings] },
      { name: 'other', types: ['Settings'], refs: [settings] },
    ]),
  })
  importClass(fixture, settings, nodeClass('Settings', { origin: settings.origin, ref: settings }))
  // an imported edge is the line it draws, not a member to list
  importClass(fixture, link, edgeClass('links_to', [{ name: 'from', types: ['User'] }]))
  expect(externalDomains(fixture)).toEqual([
    {
      origin: 'config.example.dev',
      kind: 'external',
      members: [{ name: 'Settings', ref: settings, connected: undefined }],
    },
  ])
})
