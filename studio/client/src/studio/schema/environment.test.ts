import type { EnvironmentNameLink } from '@shared/contracts/schema'

import { expect, test } from 'bun:test'

import { needsOf, settingsSummary, stateWord } from './environment'

const names: EnvironmentNameLink[] = [
  { name: 'LEDGER_TOKEN', kind: 'secret', required: true, integration: 'ledger' },
  { name: 'SUPPORT_EMAIL', kind: 'variable', required: true },
]

test('each user needs its own names: an Integration’s Provider, or the Domain’s code', () => {
  const environment = { status: 'declared' as const, names }
  expect(needsOf(environment, 'ledger')).toEqual({ status: 'declared', names: [names[0]!] })
  expect(needsOf(environment, null)).toEqual({ status: 'declared', names: [names[1]!] })
  expect(needsOf({ status: 'undeclared' }, null)).toEqual({ status: 'undeclared' })
  expect(needsOf(undefined, null)).toBeUndefined()
})

test('an Environment reads all set, or what a deploy would refuse, in the SDK’s words', () => {
  expect(
    settingsSummary({
      status: 'read',
      names: { LEDGER_TOKEN: { state: 'set' }, REGION: { state: 'default' } },
    }),
  ).toEqual({ label: 'all set', tone: 'success' })
  expect(
    settingsSummary({
      status: 'read',
      names: {
        LEDGER_TOKEN: { state: 'secret-missing', message: 'LEDGER_TOKEN is missing.' },
        SUPPORT_EMAIL: { state: 'variable-unset', message: 'SUPPORT_EMAIL is unset.' },
      },
    }),
  ).toEqual({
    label: '2 missing',
    tone: 'destructive',
    title: 'LEDGER_TOKEN is missing.\nSUPPORT_EMAIL is unset.',
  })
  expect(
    settingsSummary({ status: 'read', names: { LEDGER_TOKEN: { state: 'secret-in-vars' } } }).label,
  ).toBe('1 to fix')
  expect(settingsSummary({ status: 'unknown', reason: 'Not readable.' })).toEqual({
    label: 'unknown',
    tone: 'muted',
    title: 'Not readable.',
  })
  expect(stateWord('default', { ...names[1]!, default: 'eu' })).toBe('default eu')
})
