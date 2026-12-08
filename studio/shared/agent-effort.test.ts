import { expect, test } from 'bun:test'

import { effectiveAgentEffort } from './agent-effort'

// `ultra` → `max` (chat-effort.test.tsx) and `ultracode` → `max` (acp/client.test.ts)
// are read where the level is applied; an unknown level is dropped at the chat route.
test('a chosen level lands on the nearest rung offered, or leaves the agent on its own', () => {
  expect(effectiveAgentEffort(['low', 'medium', 'high', 'xhigh'], 'max')).toBe('xhigh')
  expect(effectiveAgentEffort(['low', 'medium', 'high'], 'minimal')).toBe('low')
  expect(effectiveAgentEffort(['medium'], 'low')).toBe('medium')
  expect(effectiveAgentEffort(['low'], undefined)).toBeUndefined()
  expect(effectiveAgentEffort(['low', 'high'], 'turbo')).toBeUndefined()
  expect(effectiveAgentEffort([], 'high')).toBeUndefined()
})
