import * as sdk from '@astrale-os/sdk/schema'
import { renderPlain, type Rule, runsOf, textOf } from '@astrale-os/visual'
import { describe, expect, test } from 'bun:test'

import {
  type CanonicalDomainSchemaV1,
  extractCanonicalSchemaFromSdk,
  type SchemaSdk,
} from '../../../../../server/introspect/canonical-schema'
import { bundle } from '../../schema/__tests__/fixture'
import { rulesOf } from '../model'
import { roleTokenCss, roleTokensOf, withRoleNames } from '../role-tokens'

/** A Domain whose Policy checks the caller holds a Role, as Domains grant access by Role. */
function shop() {
  const { classIcon, core, defineSchema, K, KernelSchema, nodeClass, policy } = sdk
  const hasRole = policy({
    input: { object: K.classes.Role },
    match: ({ input, sameNode, subject }) => sameNode(subject, input.object),
  })
  const Role = nodeClass({
    icon: classIcon.neutral,
    inheritance: 'final',
    abstract: false,
    extends: [K.classes.Role],
    policies: {
      read: ({ anyOf, check, ref, self }) =>
        anyOf(check(hasRole, ref(K.core.nodes['authority.reader'].ref)), check(hasRole, self)),
      traverse: true,
    },
  })
  const reader = core.node((): sdk.NodeClass => Role, {
    [K.classes.Named.properties.name.key]: 'reader',
  })
  const Shelf = nodeClass({
    icon: classIcon.neutral,
    policies: {
      read: ({ check, ref }) => check(hasRole, ref(reader)),
      traverse: ({ check, ref }) => check(hasRole, ref(reader)),
    },
    properties: {},
  })
  return defineSchema('shop.example.dev', {
    name: 'Shop',
    dependencies: { kernel: KernelSchema },
    classes: { Role, Shelf },
    policies: { hasRole },
    core: { nodes: { reader } },
  })
}

function ruleOn(site: string): Rule {
  const admitted = extractCanonicalSchemaFromSdk(
    sdk as unknown as SchemaSdk,
    shop() as unknown as CanonicalDomainSchemaV1,
  )
  if (admitted.status !== 'admitted') throw new Error('the shop Schema is not admitted')
  const rules = rulesOf(
    bundle(
      {},
      {
        domainId: 'shop',
        ir: admitted.ir,
        schemaRoot: admitted.root,
        schemaClosure: [...(admitted.closure ?? [])],
      },
    ),
  )
  const reading = rules.sites.find((each) => each.id === site)?.reading
  if (reading?.status !== 'read') throw new Error(`${site} has no reading`)
  return reading.rule
}

describe('a Role a Policy checks', () => {
  test('is said without the type check its Core Node always passes', () => {
    expect(renderPlain(textOf(ruleOn('class.Shelf#read'), 'en'))).toBe(
      'You may read every shelf exactly when you are the role (Shop) “reader”.',
    )
  })

  test('is one token: its name, the words around it folded, its Domain where it is foreign', () => {
    const rule = ruleOn('class.Role#read')
    const text = textOf(rule, 'en')
    const tokens = roleTokensOf(text, rule.catalogue)
    expect(tokens.map(({ name, domain, foreign }) => ({ name, domain, foreign }))).toEqual([
      { name: 'authority.reader', domain: 'Kernel', foreign: true },
    ])
    const [token] = tokens
    const runs = runsOf(text)
    expect(token!.folded.map((index) => runs[index]?.text).join('')).toBe('the role (Kernel) “”')
    const css = roleTokenCss('rule-x', tokens)
    expect(css).toContain(`.rule-x .vr-reading .vr-run[data-run="${token!.run}"]::after`)
    expect(css).toContain('content:"· Kernel"')
  })

  test('of the rule’s own Domain is said by its name alone', () => {
    const rule = ruleOn('class.Shelf#read')
    const tokens = roleTokensOf(textOf(rule, 'en'), rule.catalogue)
    expect(tokens.map(({ name, foreign }) => ({ name, foreign }))).toEqual([
      { name: 'reader', foreign: false },
    ])
    expect(roleTokenCss('rule-x', tokens)).not.toContain('::after')
    expect(roleTokenCss('rule-x', [])).toBe('')
  })

  test('is said by its name in plain words, its Domain after it where it is foreign', () => {
    const plain = (site: string) => {
      const rule = ruleOn(site)
      const text = textOf(rule, 'en')
      return renderPlain(withRoleNames(text, roleTokensOf(text, rule.catalogue)))
    }
    expect(plain('class.Shelf#read')).toBe('You may read every shelf exactly when you are reader.')
    expect(plain('class.Role#read')).toContain('you are authority.reader (Kernel)')
  })
})
