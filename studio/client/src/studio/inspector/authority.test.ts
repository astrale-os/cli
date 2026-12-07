import type { CallSite } from '@shared/contracts/schema'

import { describe, expect, test } from 'bun:test'

import { authoritiesOf } from './authority'

const site = (kind: CallSite['kind'], name: string, as?: CallSite['as']): CallSite => ({
  file: 'src/task.ts',
  line: 1,
  column: 1,
  endLine: 1,
  endColumn: 2,
  kind,
  name,
  ...(as === undefined ? {} : { as }),
})

describe('whose rights a row acts with', () => {
  test('each once, the norm first', () => {
    const sites = [
      site('mutation', 'tasks.close', 'caller'),
      site('mutation', 'tasks.close', 'executor'),
      site('mutation', 'tasks.open', 'caller'),
      site('query', 'tasks.close', 'unknown'),
    ]
    expect(authoritiesOf(sites, 'mutation', ['tasks.close', 'tasks.open'])).toEqual([
      'executor',
      'caller',
    ])
    expect(authoritiesOf(sites, 'mutation', ['tasks.open'])).toEqual(['caller'])
  })

  test('a call the behavior data reaches but places nowhere is not known', () => {
    expect(authoritiesOf([site('kernel', 'query', 'executor')], 'kernel', ['create'])).toEqual([
      'unknown',
    ])
    expect(authoritiesOf([], 'query', ['tasks.list'])).toEqual(['unknown'])
    // a site that carries none: not known either
    expect(authoritiesOf([site('kernel', 'query')], 'kernel', ['query'])).toEqual(['unknown'])
  })

  test('behavior data that places no call says nothing', () => {
    expect(authoritiesOf(undefined, 'mutation', ['tasks.close'])).toBeUndefined()
    expect(
      authoritiesOf([site('mutation', 'tasks.close', 'caller')], 'mutation', []),
    ).toBeUndefined()
  })
})
