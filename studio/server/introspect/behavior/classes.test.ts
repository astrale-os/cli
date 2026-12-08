import * as sdk from '@astrale-os/sdk/schema'
import {
  classIcon,
  defineSchema,
  edgeClass,
  method,
  nodeClass,
  valueSchema,
} from '@astrale-os/sdk/schema'
import { describe, expect, test } from 'bun:test'

import type { DefinitionLink, HandlerLink } from '../../../shared/contracts/schema'

import { extractCanonicalSchemaFromSdk } from '../canonical-schema'
import { namedClassKeys, withBehaviorClasses } from './classes'

/**
 * A repository Domain that depends on an integrations Domain for its Connections. Its Schema
 * reaches `Connection` (a Class of its own links to it); its code alone reaches `Vault`, read by a
 * Query, and `Broker`, whose Method a function calls.
 */
const string = valueSchema<string>()({ type: 'string' })
const Connection = nodeClass({
  icon: classIcon.neutral,
  policies: { read: true },
  properties: { name: string },
})
const Vault = nodeClass({
  icon: classIcon.neutral,
  inheritance: 'open',
  policies: { read: true },
  properties: { provider: string },
})
const Broker = nodeClass({
  icon: classIcon.neutral,
  policies: { read: true },
  methods: {
    credentials: method({ input: string, output: string, auth: 'authorized', policy: true }),
  },
})
const Unread = nodeClass({ icon: classIcon.neutral, policies: { read: true } })
const integrations = defineSchema('integrations.example.dev', {
  name: 'Integrations',
  classes: { Connection, Vault, Broker, Unread },
})
const Repository = nodeClass({
  icon: classIcon.neutral,
  policies: { read: true },
  properties: { name: string },
})
const connectedTo = edgeClass.directed({
  source: { as: 'repository', accepts: [Repository], outgoing: '0..1' },
  target: { as: 'connection', accepts: [Connection], incoming: '0..*' },
  policies: { read: true },
})
const repository = defineSchema('repository.example.dev', {
  name: 'Repository',
  dependencies: { integrations },
  classes: { Repository, connectedTo },
})
// a Domain whose Schema names Vault: what the DSL makes of it there is what Studio must make
const reaching = defineSchema('reaching.example.dev', {
  name: 'Reaching',
  dependencies: { integrations },
  classes: {
    Holder: nodeClass({ icon: classIcon.neutral, policies: { read: true }, extends: [Vault] }),
  },
})

const CONNECTION = 'integrations.example.dev:class.Connection'
const VAULT = 'integrations.example.dev:class.Vault'
const BROKER = 'integrations.example.dev:class.Broker'
const UNREAD = 'integrations.example.dev:class.Unread'

const query: DefinitionLink = {
  kind: 'query',
  id: 'connection.vaults',
  file: 'queries/connection.ts',
  line: 1,
  classes: [CONNECTION, VAULT],
  effects: [
    { kind: 'read', class: CONNECTION, verb: 'where', file: 'queries/connection.ts', line: 2 },
    { kind: 'read', class: VAULT, verb: 'where', file: 'queries/connection.ts', line: 3 },
  ],
}
const sync: HandlerLink = {
  owner: 'Repository',
  ownerKind: 'class',
  kind: 'action',
  method: 'sync',
  static: false,
  implemented: true,
  definitions: ['connection.vaults'],
  calls: [`${BROKER}.credentials`, 'Repository.pull'],
}

describe('the Classes of other Domains a Domain’s behavior names', () => {
  test('each Class its definitions and calls name, and each its release asks scopes on', () => {
    expect(namedClassKeys({ definitions: [query], handlerLinks: [sync] })).toEqual([
      BROKER,
      CONNECTION,
      VAULT,
    ])
    expect(
      namedClassKeys(
        { definitions: [], handlerLinks: [] },
        {
          implemented: [],
          views: [],
          roles: [],
          scopes: [
            { kind: 'call', callable: `${BROKER}.credentials` },
            {
              kind: 'class',
              class: { origin: 'integrations.example.dev', name: 'Connection' },
              operations: ['read'],
            },
          ],
        },
      ),
    ).toEqual([BROKER, CONNECTION])
  })

  test('those the Schema does not reach are resolved from the dependencies, its footprint kept', () => {
    const { ir } = extractCanonicalSchemaFromSdk(sdk, repository)
    expect(Object.keys(ir.importedClassesByKey)).not.toContain(VAULT)
    const read = withBehaviorClasses(ir, {
      overlay: { definitions: [query], handlerLinks: [sync] },
      closure: [integrations],
    })
    expect(Object.keys(read.importedClassesByKey).sort()).toEqual(
      [...Object.keys(ir.importedClassesByKey), BROKER, VAULT].sort(),
    )
    // as the DSL makes them where a Schema reaches them
    const reached = extractCanonicalSchemaFromSdk(sdk, reaching).ir.importedClassesByKey
    expect(read.importedClassesByKey[VAULT as keyof typeof reached]).toEqual(
      reached[VAULT as keyof typeof reached],
    )
    expect(
      read.importedClassesByKey[BROKER as keyof typeof reached]?.methods.credentials,
    ).toBeDefined()
    // Structure draws what the Schema reaches: the footprint is the DSL's
    expect(read.importsByKey).toEqual(ir.importsByKey)
    // nothing more than what is named
    expect(Object.keys(read.importedClassesByKey)).not.toContain(UNREAD)
  })

  test('the IR is kept as it is when nothing is added: no closure, or none it declares', () => {
    const { ir } = extractCanonicalSchemaFromSdk(sdk, repository)
    const overlay = { definitions: [query], handlerLinks: [sync] }
    expect(withBehaviorClasses(ir, { overlay, closure: null })).toBe(ir)
    expect(withBehaviorClasses(ir, { overlay, closure: [] })).toBe(ir)
    expect(
      withBehaviorClasses(ir, {
        overlay: { definitions: [], handlerLinks: [{ ...sync, calls: ['Repository.pull'] }] },
        closure: [integrations],
      }),
    ).toBe(ir)
  })
})
