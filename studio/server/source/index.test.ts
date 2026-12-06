import { expect, test } from 'bun:test'

import { requestedSource } from '.'

const asked = (query: string) => requestedSource(new URL(`http://127.0.0.1/api/x${query}`))

test('a read names its source: Build by default, Live by an instance the CLI could name', () => {
  expect(asked('')).toMatchObject({ ref: { kind: 'build' } })
  for (const instance of ['', '-i', '--as=root', 'a b'])
    expect(asked(`?live=${encodeURIComponent(instance)}`)).toHaveProperty('problem')
})

test('a Live read as an identity is its own source; one naming no identity id is refused', () => {
  const root = asked('?live=alpha')
  const viewer = asked('?live=alpha&as=ada')
  expect(viewer).toMatchObject({ ref: { kind: 'live', instance: 'alpha', as: 'ada' } })
  expect(viewer).not.toBe(root)
  expect(asked('?live=alpha&as=ada')).toBe(viewer)
  expect(asked('?live=alpha&as=a%20b')).toHaveProperty('problem')
})
