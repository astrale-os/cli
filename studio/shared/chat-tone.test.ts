import { expect, test } from 'bun:test'

import { nextChatTone } from './chat-tone'

const open = (...tones: number[]) => tones.map((tone) => ({ harness: 'claude', tone }))

// The brand, the ring, a freed hue and the brand handoff are walked on the store
// itself (server/agent/chats.test.ts); what a store cannot easily line up is a ring
// whose lowest hue is not the least used, or is the newest tab's.
test('a new tab takes the least used hue, never its neighbour’s while another is as free', () => {
  expect(nextChatTone(open(0, 1, 2), 'claude')).toBe(3)
  expect(nextChatTone(open(0, 2, 3, 4, 5, 1), 'claude')).toBe(2)
})
