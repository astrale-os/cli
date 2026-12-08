import type { DefinitionLink, HandlerLink, IrClass } from '@shared/contracts/schema'

import { KERNEL_ORIGIN } from '@shared/contracts/project'
import { describe, expect, test } from 'bun:test'

import { behaviorOf } from '../inspector/behavior'
import { anchorOf, targetOf } from '../inspector/target'
import { bundle, classRef, importClass, nodeClass } from '../schema/__tests__/fixture'
import { foreignCallableOf } from '../schema/definitions'
import { behaviorModel, projectBehavior } from './behavior'

/**
 * A shipping Domain whose functions call into a billing Domain it depends on: `dispatch` opens an
 * Invoice there and sends it, `cancel` voids one. What billing's Methods do is billing's to say;
 * what shipping knows is that it calls them, what they take, and which of its functions do.
 */
const BILLING = 'billing.example.dev'
const method = (name: string, more: Partial<IrClass['methods'][string]> = {}) => ({
  name,
  input: { type: 'object' as const, properties: { amount: { type: 'number' as const } } },
  output: { mode: 'value' as const, schema: {} },
  static: false,
  abstract: false,
  executable: true,
  ...more,
})
const handler = (owner: string, name: string, calls: string[]): HandlerLink => ({
  owner,
  ownerKind: 'class',
  kind: 'action',
  method: name,
  static: false,
  handlerFile: `functions/${name}.ts`,
  handlerLine: 3,
  implemented: true,
  ...(calls.length > 0 ? { calls } : {}),
})
const OPEN = `${BILLING}:class.Invoice.open`
const SEND = `${BILLING}:class.Invoice.send`
const VOID = `${BILLING}:class.Invoice.void`

function shipping() {
  const invoice = classRef(BILLING, 'Invoice')
  const fixture = bundle({
    Parcel: nodeClass('Parcel', {
      methods: {
        dispatch: method('dispatch'),
        cancel: method('cancel'),
        weigh: method('weigh'),
      },
    }),
  })
  importClass(
    fixture,
    invoice,
    nodeClass('Invoice', {
      origin: BILLING,
      ref: invoice,
      methods: {
        open: method('open', { static: true, description: 'Open an Invoice for a payer.' }),
        send: method('send'),
        void: method('void'),
        settle: method('settle'),
      },
    }),
  )
  fixture.overlay.handlerLinks = [
    handler('Parcel', 'dispatch', [OPEN, SEND, 'Parcel.weigh']),
    handler('Parcel', 'cancel', [VOID]),
    handler('Parcel', 'weigh', []),
  ]
  return fixture
}

describe('a function that calls into another Domain', () => {
  test('a call is another Domain’s by its Class’s Key; the Domain’s own is not', () => {
    expect(foreignCallableOf(OPEN)).toEqual({
      ref: { origin: BILLING, kind: 'class', name: 'Invoice' },
      method: 'open',
    })
    expect(foreignCallableOf('Parcel.weigh')).toBeUndefined()
    expect(foreignCallableOf('dispatchAll')).toBeUndefined()
  })

  test('the model keeps every Method called there, once, whoever calls it', () => {
    const model = behaviorModel(shipping())
    expect([...model.foreign.keys()]).toEqual([
      `function.${VOID}`,
      `function.${OPEN}`,
      `function.${SEND}`,
    ])
    expect(model.functions.find((fn) => fn.key === 'Parcel.dispatch')!.callees).toEqual([
      'function.Parcel.weigh',
      `function.${OPEN}`,
      `function.${SEND}`,
    ])
  })

  test('the other Domain is one box outside, the Methods called its rows, each call drawn at rest', () => {
    const scene = projectBehavior(shipping(), {})
    const called = scene.nodes.filter((node) => node.kind === 'foreign function')
    expect(called.map((node) => [node.label, node.sublabel, node.group, node.column])).toEqual([
      ['open', 'Invoice', `domain.${BILLING}`, 0],
      ['send', 'Invoice', `domain.${BILLING}`, 0],
      ['void', 'Invoice', `domain.${BILLING}`, 0],
    ])
    // a Method nobody calls here is not drawn: this is not that Domain's canvas
    expect(scene.nodes.some((node) => node.id.endsWith('Invoice.settle'))).toBe(false)
    expect(scene.groups.find((group) => group.id === `domain.${BILLING}`)).toEqual({
      id: `domain.${BILLING}`,
      label: 'Billing',
      members: 'rows',
      caption: 'Domain · 3 functions called',
    })
    const calls = scene.links.filter((link) => link.id.startsWith('calls:'))
    expect(calls.map((link) => [link.id, link.latent === true])).toEqual([
      // a call inside the Domain waits for its function to be lit; one that leaves it is drawn
      ['calls:function.Parcel.cancel:function.' + VOID, false],
      ['calls:function.Parcel.dispatch:function.Parcel.weigh', true],
      ['calls:function.Parcel.dispatch:function.' + OPEN, false],
      ['calls:function.Parcel.dispatch:function.' + SEND, false],
    ])
    const dispatch = scene.nodes.find((node) => node.id === 'function.Parcel.dispatch')!
    expect(dispatch.signs?.find((sign) => sign.shape === 'text')).toMatchObject({
      text: 'calls 3',
      title: 'calls Parcel.weigh · Invoice.open of Billing · Invoice.send of Billing',
    })
  })

  test('the Index lists them under their Domain', () => {
    const scene = projectBehavior(shipping(), {})
    expect(
      scene
        .index!.entries.filter((entry) => entry.group === `domain.${BILLING}`)
        .map((entry) => entry.label),
    ).toEqual(['open', 'send', 'void'])
  })

  test('its page says whose it is, what it takes and who calls it here; what it does is not this Domain’s', () => {
    const fixture = shipping()
    const target = targetOf(fixture, `function.${OPEN}`)
    expect(target).toMatchObject({
      kind: 'function',
      name: 'open',
      owner: 'Invoice',
      origin: BILLING,
      static: true,
    })
    // a comment on it is filed under itself: no Class of this Domain declares it
    expect(anchorOf(target)).toBe(`function.${OPEN}`)
    const behavior = behaviorOf(fixture, target)
    if (behavior?.kind !== 'function') throw new Error('not a function')
    expect(behavior.foreign).toEqual({ origin: BILLING, domain: 'Billing', name: 'Invoice.open' })
    expect(behavior.description).toBe('Open an Invoice for a payer.')
    expect(behavior.input.map((field) => field.name)).toEqual(['amount'])
    expect(behavior.calledBy.map((caller) => caller.key)).toEqual(['Parcel.dispatch'])
    expect(behavior.changes).toEqual([])

    // the caller's page names it by its Domain
    const dispatch = behaviorOf(fixture, targetOf(fixture, 'function.Parcel.dispatch'))
    if (dispatch?.kind !== 'function') throw new Error('not a function')
    expect(
      dispatch.calls.map((call) => [call.key, call.foreign?.name, call.foreign?.domain]),
    ).toEqual([
      ['Parcel.weigh', undefined, undefined],
      [OPEN, 'Invoice.open', 'Billing'],
      [SEND, 'Invoice.send', 'Billing'],
    ])
  })

  test('a Method the Schema does not hold, or one of the Domain itself, is no such target', () => {
    const fixture = shipping()
    expect(targetOf(fixture, `function.${BILLING}:class.Invoice.refund`).kind).toBe('missing')
    expect(targetOf(fixture, `function.${BILLING}:class.Ledger.open`).kind).toBe('missing')
    expect(targetOf(fixture, 'function.Parcel.weigh')).toMatchObject({
      kind: 'function',
      owner: 'Parcel',
    })
  })
})

/**
 * The same shipping Domain, its functions reading billing's Classes through Queries: `dispatch`
 * reads Invoices, `cancel` Invoices and a Ledger, a Class none of the Schemas read declares.
 */
const INVOICE = `${BILLING}:class.Invoice`
const LEDGER = `${BILLING}:class.Ledger`
const query = (id: string, classes: string[]): DefinitionLink => ({
  kind: 'query',
  id,
  file: 'queries/parcel.ts',
  line: 1,
  classes,
  effects: classes.map((name) => ({
    kind: 'read',
    class: name,
    verb: 'where',
    file: 'queries/parcel.ts',
    line: 2,
    role: 'root',
  })),
})

function reading() {
  const fixture = shipping()
  fixture.overlay.definitions = [
    query('parcel.invoices', [INVOICE]),
    query('parcel.ledger', [LEDGER]),
  ]
  fixture.overlay.handlerLinks = [
    { ...handler('Parcel', 'dispatch', []), definitions: ['parcel.invoices'] },
    { ...handler('Parcel', 'cancel', []), definitions: ['parcel.invoices', 'parcel.ledger'] },
    handler('Parcel', 'weigh', []),
  ]
  return fixture
}

describe('a function that reads another Domain’s Class', () => {
  test('the read leaves the Domain: drawn at rest, its card that Domain’s, counting its readers', () => {
    const scene = projectBehavior(reading(), {})
    const reads = scene.links.filter((link) => link.kind === 'read')
    expect(reads.map((link) => [link.id, link.dashed])).toEqual([
      [`read:function.Parcel.cancel:class.${INVOICE}`, true],
      [`read:function.Parcel.dispatch:class.${INVOICE}`, true],
    ])
    const invoice = scene.nodes.find((node) => node.id === `class.${INVOICE}`)!
    expect([invoice.kind, invoice.label, invoice.sublabel]).toEqual([
      'imported class',
      'Invoice',
      'billing',
    ])
    expect(invoice.tallies).toEqual([{ label: 'read by 2', value: 2, tone: 'read' }])
  })

  test('a Class the Schemas read do not hold is said on its reader, never left out', () => {
    const model = behaviorModel(reading())
    const cancel = model.functions.find((fn) => fn.key === 'Parcel.cancel')!
    expect(cancel.reads).toEqual([`class.${INVOICE}`])
    expect(cancel.gaps).toEqual([`it reads ${LEDGER}, which isn’t in the Schemas read`])
    const dispatch = model.functions.find((fn) => fn.key === 'Parcel.dispatch')!
    expect(dispatch.gaps).toEqual([])
  })

  test('a read of the Domain’s own Class, or the Kernel’s, still waits for the Reads option', () => {
    const fixture = reading()
    const identity = classRef(KERNEL_ORIGIN, 'Identity')
    importClass(fixture, identity, nodeClass('Identity', { origin: KERNEL_ORIGIN, ref: identity }))
    fixture.overlay.definitions.push(
      query('parcel.mine', ['Parcel', `${KERNEL_ORIGIN}:class.Identity`]),
    )
    fixture.overlay.handlerLinks[2] = {
      ...handler('Parcel', 'weigh', []),
      definitions: ['parcel.mine'],
    }
    const drawn = (reads: boolean) =>
      projectBehavior(fixture, { reads })
        .links.filter((link) => link.kind === 'read')
        .map((link) => link.id)
    const kernel = `read:function.Parcel.weigh:class.${KERNEL_ORIGIN}:class.Identity`
    expect(drawn(false)).not.toContain('read:function.Parcel.weigh:class.Parcel')
    expect(drawn(false)).not.toContain(kernel)
    expect(drawn(true)).toContain('read:function.Parcel.weigh:class.Parcel')
    expect(drawn(true)).toContain(kernel)
  })
})

describe('a call the release asks of another Domain that no function read makes', () => {
  test('is drawn, said to be made by code the reading does not follow', () => {
    const fixture = shipping()
    fixture.release = {
      implemented: [],
      views: [],
      roles: [],
      scopes: [{ kind: 'call', callable: `${BILLING}:class.Invoice.settle` }],
    }
    const node = projectBehavior(fixture, {}).nodes.find(
      (each) => each.id === `function.${BILLING}:class.Invoice.settle`,
    )!
    expect(node.signs).toEqual([
      expect.objectContaining({
        text: 'may call',
        title: expect.stringContaining('No function read calls it'),
      }),
    ])
  })
})
