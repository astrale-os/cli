import { describe, expect, test } from 'bun:test'

import { unread, type UnreadReason } from './rules/catalogue'
import { constraintsOf } from './rules/constraints'
import {
  BEHAVIOR_UNKNOWN,
  cantTell,
  EARLIER_SCHEMA,
  fromDomain,
  NO_IDENTITIES,
  instanceState,
  onePage,
  routesNotShown,
  ruleState,
  shownIn,
  type State,
  UNKNOWN_ON_INSTANCE,
  UNKNOWN_VIEW_CODE,
  unknownQueries,
} from './states'

/** Every reason a rule has no sentence: the record keeps the list whole as the union grows. */
const REASONS = Object.keys({
  'not-admitted': true,
  'no-closure': true,
  'missing-policy': true,
  refused: true,
  'at-creation': true,
  'set-once': true,
  automatic: true,
  'slug-key': true,
  unused: true,
  foreign: true,
  contract: true,
  'not-enumerated': true,
} satisfies Record<UnreadReason, true>) as UnreadReason[]

/** The Studio's own machinery, which a Domain's author never meets. */
const JARGON = /\b(read|reading|reader|admitted|closure|canonical|enumerated|invariant|bundle)\b/i

const isShort = ({ label, hint }: State) =>
  label.split(' ').length <= 5 && (hint === undefined || hint.split(/[.;] /).length === 1)

describe('a rule with no sentence', () => {
  test('says a few plain words, and at most one short hint', () => {
    for (const reason of REASONS) {
      const state = ruleState(unread(reason, { subject: 'acme:policy.Owner' }))
      expect(isShort(state)).toBe(true)
      expect(`${state.label} ${state.hint ?? ''}`).not.toMatch(JARGON)
    }
  })

  test('names a Policy by its name, never its key', () => {
    const state = ruleState(unread('missing-policy', { subject: 'acme:policy.Owner' }))
    expect(state).toMatchObject({ label: 'Policy not found', tone: 'warning' })
    expect(state.hint).toBe('No Domain declares Owner.')
  })

  test('keeps why it failed out of sight', () => {
    const state = ruleState(unread('refused', { error: 'closure missing kernel' }))
    expect(JSON.stringify(state)).not.toContain('closure')
  })
})

test('an immutable or automatic Property is a state, not a sentence', () => {
  const root = {
    origin: 'acme',
    classes: {
      Release: {
        kind: 'node',
        properties: {
          releasedAt: { immutable: 'create' },
          version: { immutable: 'always' },
          updatedAt: { auto: { on: ['update'] } },
        },
      },
    },
  } as unknown as Parameters<typeof constraintsOf>[0]
  const labels = constraintsOf(root).map(({ declaration, written }) => [
    declaration,
    'status' in written ? ruleState(written).label : 'invariant',
  ])
  expect(labels).toEqual([
    ['releasedAt · immutable create', 'Set at creation only'],
    ['version · immutable always', 'Set once'],
    ['updatedAt · auto on update', 'Set automatically'],
  ])
})

test('every other state is as short, and plain', () => {
  const states = [
    fromDomain('acme.example'),
    shownIn('behavior'),
    NO_IDENTITIES,
    EARLIER_SCHEMA,
    UNKNOWN_ON_INSTANCE,
    UNKNOWN_VIEW_CODE,
    BEHAVIOR_UNKNOWN,
    unknownQueries('This deployment publishes no Queries.'),
    instanceState('no-origin', 'demo', ''),
    onePage(),
    routesNotShown(2),
    cantTell(['it calls x, which wasn’t found']),
  ]
  for (const state of states) {
    expect(isShort(state)).toBe(true)
    expect(state.label).not.toMatch(JARGON)
  }
  expect(shownIn('behavior').label).toBe('Shown in Behavior')
})
