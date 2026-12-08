import { describe, expect, test } from 'bun:test'

import type { OperationReach } from './behavior'

import { callRowsOf, definitionName } from './calls'

const reach = (key: string, operation: string) =>
  ({ target: `integration.${key}`, key, contract: key, operation }) as OperationReach

describe('what a function calls', () => {
  test('an operation reached twice, or a Kernel operation named twice, is listed once', () => {
    const rows = callRowsOf({
      reaches: [reach('ledger', 'record'), reach('ledger', 'record')],
      calls: [],
      kernelCalls: ['query', 'query'],
    })
    expect(rows.map((row) => row.key)).toEqual(['ledger.record', 'query'])
  })

  test('a Kernel operation reads in words, an unknown one by its code', () => {
    const rows = callRowsOf({
      reaches: [],
      calls: [],
      kernelCalls: ['query', 'content.download', 'somethingNew'],
    })
    expect(rows.map((row) => row.kind === 'kernel' && row.words)).toEqual([
      'reads the graph',
      'downloads a file',
      'somethingNew',
    ])
  })
})

describe('a mutation’s or a query’s plain name', () => {
  test('its Domain left out, its parts apart', () => {
    expect(definitionName('crm.invoice.settle', 'crm')).toBe('invoice · settle')
    // another Domain's keeps its Domain
    expect(definitionName('billing.invoice.settle', 'crm')).toBe('billing · invoice · settle')
    expect(definitionName('settle', 'settle')).toBe('settle')
  })
})
