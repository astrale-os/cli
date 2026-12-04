import { describe, expect, test } from 'bun:test'

import type { Scene, SceneNode } from '../scene/types'

import { bundle, edgeClass, nodeClass } from '../../schema-studio/__tests__/fixture'
import { projectStructure } from '../lenses/structure'
import { arrange } from '../scene/arrange'
import { boxModels } from './layout'
import {
  estimateText,
  fitLines,
  LEGIBLE_TEXT,
  FONTS,
  namesIn,
  NOTE,
  rulesLegible,
  type TextMeasure,
} from './metrics'

/** One unit per character, whatever the font: lines are as wide as their characters. */
const chars: TextMeasure = (text) => text.length

describe('a phrase in its lines', () => {
  const phrase = 'either it is reported by you, or you are a member of the project that holds it'

  test('fits whole where it can, broken between words', () => {
    expect(fitLines(phrase, 200, 3, chars)).toEqual([phrase])
    const lines = fitLines(phrase, 30, 3, chars)
    expect(lines).toEqual([
      'either it is reported by you,',
      'or you are a member of the',
      'project that holds it',
    ])
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(30)
  })

  test('past its lines, ends after the words that still fit, never in its middle', () => {
    const lines = fitLines(phrase, 20, 3, chars)
    expect(lines).toHaveLength(3)
    expect(lines.at(-1)).toMatch(/…$/u)
    for (const line of lines) {
      expect(line).not.toMatch(/ … /u)
      expect(line.length).toBeLessThanOrEqual(20)
    }
    expect(phrase.startsWith(lines.join(' ').slice(0, -1))).toBe(true)
  })

  test('a cut never leaves a separator before its "…"', () => {
    expect(fitLines('read, write, delete, and more', 7, 1, chars)).toEqual(['read…'])
  })

  test('a word wider than the room stands alone on its line', () => {
    expect(fitLines('instance_runs_on_host · at most one', 10, 3, chars)[0]).toBe(
      'instance_runs_on_host',
    )
  })
})

describe('when rule phrases read', () => {
  const at = (pixels: number) => pixels / FONTS.ruleText.size

  test('from the size they read at; below it, a row is a mark', () => {
    expect(rulesLegible(at(LEGIBLE_TEXT.show), false)).toBe(true)
    expect(rulesLegible(at(LEGIBLE_TEXT.show) - 0.01, false)).toBe(false)
  })

  test('a zoom resting between the two sizes keeps what it showed', () => {
    const between = at((LEGIBLE_TEXT.show + LEGIBLE_TEXT.hide) / 2)
    expect(rulesLegible(between, true)).toBe(true)
    expect(rulesLegible(between, false)).toBe(false)
    expect(rulesLegible(at(LEGIBLE_TEXT.hide) - 0.01, true)).toBe(false)
  })
})

describe('the functions a rule row names', () => {
  const names = ['rename', 'archive', 'restore', 'transfer'].map((label) => ({
    id: `function.Host.${label}`,
    rule: `class.Host.method.${label}#call`,
    label,
  }))
  const labels = (shown: { label: string }[]) => shown.map((name) => name.label)

  test('in order, as many as fit, the rest counted', () => {
    const placed = namesIn(names, 'rename, archive, +2'.length, chars)
    expect(labels(placed.shown)).toEqual(['rename', 'archive'])
    expect(placed.more).toBe(2)
  })

  test('a lit one counted in "+N" is drawn by name, in its place among the others', () => {
    const room = 'rename, transfer, +2'.length
    const lit = namesIn(names, room, chars, (name) => name.label === 'transfer')
    expect(labels(lit.shown)).toEqual(['rename', 'transfer'])
    expect(lit.more).toBe(2)
    // however long it is, a lit name is drawn, alone if it must be
    const narrow = namesIn(names, 4, chars, (name) => name.label === 'transfer')
    expect(labels(narrow.shown)).toEqual(['transfer'])
  })
})

describe('what a card says of itself', () => {
  const card: SceneNode = {
    id: 'view.board',
    kind: 'view',
    shape: 'card',
    label: 'board',
    badges: [{ label: 'single-page app', tone: 'muted' }],
  }
  const model = (node: SceneNode) => {
    const scene: Scene = { key: node.id, nodes: [node], links: [], groups: [], folded: [] }
    return boxModels(arrange(scene, { collapsed: new Set() }), 'compact', estimateText).get(
      node.id,
    )!
  }

  test('reads under its badges, on a few whole lines, and the card grows to hold them', () => {
    const plain = model(card)
    const noted = model({
      ...card,
      note: 'Where the team plans its week: every open task, who holds it, and what blocks it from closing before Friday.',
    })
    expect(plain.note).toBeUndefined()
    expect(noted.note!.length).toBeGreaterThan(1)
    expect(noted.note!.length).toBeLessThanOrEqual(NOTE.lines)
    expect(noted.noteTop!).toBeGreaterThanOrEqual(plain.height - NOTE.bottom)
    expect(noted.height).toBe(noted.noteTop! + noted.note!.length * NOTE.lineH + NOTE.bottom)
    expect(noted.width).toBeGreaterThanOrEqual(NOTE.width)
  })
})

describe('a row of a box', () => {
  test('makes room for the icon before its name and the mark after it', () => {
    const widthOf = (marks: Pick<SceneNode, 'icon' | 'nameMark'>) => {
      const scene: Scene = {
        key: 'rows',
        nodes: [
          {
            id: 'function.sweep',
            kind: 'function',
            shape: 'card',
            label: 'sweepExpiredInvitations',
            group: 'module.jobs',
            ...marks,
          },
        ],
        links: [],
        groups: [{ id: 'module.jobs', label: 'jobs', members: 'rows' }],
        folded: [],
      }
      return boxModels(arrange(scene, { collapsed: new Set() }), 'compact', estimateText).get(
        'module.jobs',
      )!.width
    }
    const bare = widthOf({})
    const kind = widthOf({ icon: { glyph: 'workflow' } })
    expect(kind).toBeGreaterThan(bare)
    expect(
      widthOf({ icon: { glyph: 'workflow' }, nameMark: { glyph: 'schedule', title: 'Scheduled' } }),
    ).toBeGreaterThan(kind)
  })
})

describe('a group of rows', () => {
  test('lists its members without the qualifier that says its name again', () => {
    const scene: Scene = {
      key: 'member-rows',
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
          id: 'function.Reply.delete',
          kind: 'function',
          shape: 'card',
          label: 'delete',
          sublabel: 'Reply',
          group: 'module.comment',
        },
      ],
      links: [],
      groups: [{ id: 'module.comment', label: 'Comments', members: 'rows' }],
      folded: [],
    }
    const box = boxModels(arrange(scene, { collapsed: new Set() }), 'compact', estimateText).get(
      'module.comment',
    )!
    expect(box.rows.map((row) => [row.label, row.detail])).toEqual([
      ['delete', undefined],
      ['delete', 'Reply'],
    ])
  })
})

describe('what a card unfolds when near', () => {
  /** A Scene's box models in the middle and near: its compact and full details. */
  const byZoom = (scene: Scene) => {
    const arrangement = arrange(scene, { collapsed: new Set() })
    return {
      middle: boxModels(arrangement, 'compact', estimateText),
      near: boxModels(arrangement, 'full', estimateText),
    }
  }

  test('the rows it holds of its own, the card growing to hold them', () => {
    const models = byZoom({
      key: 'own-rows',
      nodes: [
        {
          id: 'node.first',
          kind: 'node',
          shape: 'card',
          label: 'first',
          rows: [
            { id: 'node.first.property.title', label: 'title', detail: 'Hello' },
            { id: 'node.first.property.size', label: 'size', detail: '3' },
          ],
        },
      ],
      links: [],
      groups: [],
      folded: [],
    })
    const middle = models.middle.get('node.first')!
    const close = models.near.get('node.first')!
    expect(middle.rows).toEqual([])
    expect(close.rows.map((row) => row.label)).toEqual(['title', 'size'])
    expect(close.height).toBeGreaterThan(middle.height)
  })

  test('a row of words is measured in the interface’s face, a row of code as code', () => {
    const widthOf = (words: boolean) =>
      byZoom({
        key: 'row-face',
        nodes: [
          {
            id: 'view.application',
            kind: 'view',
            shape: 'card',
            label: 'a',
            rows: [
              {
                id: 'view.application#reads',
                label: 'administrators and their delegations',
                ...(words ? { words: true as const } : {}),
              },
            ],
          },
        ],
        links: [],
        groups: [],
        folded: [],
      }).near.get('view.application')!.width
    expect(widthOf(true)).toBeLessThan(widthOf(false))
    expect(FONTS.rowWords.mono).toBeUndefined()
    expect(FONTS.row.mono).toBe(true)
  })

  test('nothing of a Class’s Properties: its card reads as in the middle', () => {
    const models = byZoom(
      projectStructure(
        bundle({
          Order: nodeClass('Order', {
            properties: {
              reference: { type: 'string' },
              placedAt: { type: 'string', format: 'date-time' },
              total: { type: 'number' },
            },
            required: ['reference', 'total'],
          }),
          Customer: nodeClass('Customer', { properties: { name: { type: 'string' } } }),
          placed_by: edgeClass('placed_by', [
            { name: 'order', types: ['Order'], cardinality: { min: 0, max: null } },
            { name: 'customer', types: ['Customer'], cardinality: { min: 1, max: 1 } },
          ]),
        }),
        {},
      ),
    )
    for (const id of ['class.Order', 'class.Customer']) {
      expect(models.near.get(id)!.rows).toEqual([])
      expect(models.near.get(id)).toEqual(models.middle.get(id)!)
    }
  })
})
