import { expect, test } from 'bun:test'

import { requestedSource } from '.'

const asked = (query: string) => requestedSource(new URL(`http://127.0.0.1/api/x${query}`))

test('a read names its source: Build by default, Live by an instance the CLI could name', () => {
  expect(asked('')).toMatchObject({ ref: { kind: 'build' } })
  for (const instance of ['', '-i', '--as=root', 'a b'])
    expect(asked(`?live=${encodeURIComponent(instance)}`)).toHaveProperty('problem')
})
