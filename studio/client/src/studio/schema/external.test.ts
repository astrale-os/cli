import { expect, test } from 'bun:test'

import { bundle, classRef, edgeClass, importClass, nodeClass } from './__tests__/fixture'
import { crossDomainEdges, externalDomains } from './external'

test('retains exact external Class identity and cardinality on cross-domain edges', () => {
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

  expect(crossDomainEdges(fixture)).toEqual([
    expect.objectContaining({
      edge: 'assigned_to',
      from: 'User',
      origin: 'remote.example.dev',
      to: 'Remote',
      toRef: remote,
      fromCard: { min: 1, max: 1 },
      toCard: { min: 0, max: null },
    }),
  ])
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
  const fixture = bundle({ User: nodeClass('User') })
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

test('an unqualified endpoint is the local Class, even when an import shares its name', () => {
  const remoteUser = classRef('remote.example.dev', 'User')
  const remote = classRef('remote.example.dev', 'Remote')
  const fixture = bundle({
    User: nodeClass('User'),
    assigned_to: edgeClass('assigned_to', [
      { name: 'user', types: ['User'], cardinality: { min: 1, max: 1 } },
      { name: 'target', types: ['Remote'], refs: [remote], cardinality: { min: 0, max: null } },
    ]),
  })
  importClass(
    fixture,
    remoteUser,
    nodeClass('User', { origin: remoteUser.origin, ref: remoteUser }),
  )
  importClass(fixture, remote, nodeClass('Remote', { origin: remote.origin, ref: remote }))

  const [edge, ...rest] = crossDomainEdges(fixture)
  expect(rest).toEqual([])
  expect(edge).toMatchObject({ edge: 'assigned_to', from: 'User', to: 'Remote', toRef: remote })
  expect(edge).not.toHaveProperty('fromRef')
})
