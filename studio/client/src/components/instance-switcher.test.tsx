import type { InstanceInfo } from '@shared/contracts/project'

import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'

import { activeInstanceWarning, InstanceList } from './instance-switcher'

const owned: InstanceInfo = {
  name: 'mine',
  url: 'https://mine.eu.astrale.ai/api',
  active: false,
  kind: 'bookmark',
  owned: true,
}

test('an owned active instance, or none active, warns of nothing', () => {
  const member: InstanceInfo = { ...owned, name: 'team', owned: false, reason: 'Not owner' }
  expect(activeInstanceWarning([{ ...owned, active: true }, member])).toBeNull()
  expect(activeInstanceWarning([owned, member])).toBeNull()
})

test('while the instances load, the list shows a loader instead of "No instances found"', () => {
  const loading = renderToStaticMarkup(
    <InstanceList instances={[]} loading switching={null} onPick={() => {}} />,
  )
  expect(loading).toContain('role="status"')
  expect(loading).toContain('aria-label="Loading instances"')
  expect(loading).toContain('animate-pulse')
  expect(loading).not.toContain('animate-spin')
  expect(loading).not.toContain('No instances found')

  const empty = renderToStaticMarkup(
    <InstanceList instances={[]} switching={null} onPick={() => {}} />,
  )
  expect(empty).toContain('No instances found')
  expect(empty).not.toContain('Loading instances')
})
