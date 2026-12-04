import { expect, test } from 'bun:test'

import { generalSettingsPatch } from './fields'

const values = {
  introspectTimeoutMs: '60000',
  instancePollMs: '30000',
  updatesPollMs: '600000',
  viewProbeTimeoutMs: '8000',
}

test('the Details numbers save as numbers, and one outside its range is refused, naming the range', () => {
  expect(generalSettingsPatch(values)).toEqual({
    introspectTimeoutMs: 60_000,
    instancePollMs: 30_000,
    updatesPollMs: 600_000,
    viewProbeTimeoutMs: 8_000,
  })
  expect(() => generalSettingsPatch({ ...values, instancePollMs: '10' })).toThrow(
    'Instance status poll must be a whole number from 1000 to 3600000 ms',
  )
  expect(() => generalSettingsPatch({ ...values, viewProbeTimeoutMs: '' })).toThrow(
    'View URL probe timeout must be a whole number',
  )
})
