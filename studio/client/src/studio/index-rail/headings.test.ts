import { describe, expect, test } from 'bun:test'

import type { Scene } from '../scene/types'

import { indexRows } from './model'

/** Two modules of functions, each a Class's Methods but one, and a function no module holds. */
const scene: Scene = {
  key: 'functions',
  nodes: [
    {
      id: 'function.Comment.delete',
      kind: 'function',
      shape: 'card',
      label: 'delete',
      sublabel: 'Comment',
      group: 'module.comment',
    },
    {
      id: 'function.Invoice.settle',
      kind: 'function',
      shape: 'card',
      label: 'settle',
      sublabel: 'Invoice',
      group: 'module.billing',
    },
    {
      id: 'function.Issue.close',
      kind: 'function',
      shape: 'card',
      label: 'close',
      sublabel: 'Issue',
    },
  ],
  links: [],
  groups: [
    { id: 'module.comment', label: 'Comment', members: 'rows' },
    { id: 'module.billing', label: 'Billing', members: 'rows' },
  ],
  folded: [],
}

describe('an item under its heading', () => {
  test('does not say the heading’s name again; what else it says, it keeps', () => {
    const items = new Map(
      indexRows(scene, new Set()).flatMap((row) => (row.type === 'item' ? [[row.id, row]] : [])),
    )
    expect(items.get('function.Comment.delete')?.sublabel).toBeUndefined()
    expect(items.get('function.Invoice.settle')?.sublabel).toBe('Invoice')
    // under no heading, it says it
    expect(items.get('function.Issue.close')?.sublabel).toBe('Issue')
  })
})
