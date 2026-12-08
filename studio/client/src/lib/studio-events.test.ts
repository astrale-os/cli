import type { AgentEvent, AgentRun } from '@shared/contracts/agent'

import { expect, test } from 'bun:test'

import { type StudioEventEffect, studioEventEffects } from './studio-events'

const RECONNECT: StudioEventEffect[] = [
  { type: 'invalidate-project' },
  { type: 'invalidate-folder' },
  { type: 'invalidate-agent' },
  { type: 'invalidate-agent-history' },
  { type: 'invalidate-chats' },
  { type: 'invalidate-installs' },
  { type: 'invalidate-repositories' },
  { type: 'invalidate-index' },
]

test('each event invalidates its own scope: a domain, the Project, chats, or all on reconnect', () => {
  expect(studioEventEffects({ type: 'hello', domains: ['billing', 'support'] })).toEqual([
    { type: 'invalidate-domain', domainId: 'billing' },
    { type: 'invalidate-domain', domainId: 'support' },
    ...RECONNECT,
  ])
  expect(studioEventEffects({ type: 'hello', domains: [] })).toEqual(RECONNECT)
  expect(studioEventEffects({ type: 'schema-diff', domainId: 'billing' })).toEqual([
    { type: 'invalidate-domain', domainId: 'billing' },
    { type: 'invalidate-project-domains' },
  ])
  expect(studioEventEffects({ type: 'project-domains' })).toEqual([
    { type: 'invalidate-project-domains' },
  ])
  // the server says when the Project read holds a new answer; nothing else asks it again
  expect(studioEventEffects({ type: 'project' })).toEqual([{ type: 'invalidate-project' }])
  // another folder is read: nothing on the page belongs to it, so the page starts again
  expect(studioEventEffects({ type: 'folder', root: '/work/desk' })).toEqual([{ type: 'reopen' }])
  expect(studioEventEffects({ type: 'comments', domainId: 'billing' })).toEqual([
    { type: 'invalidate-domain', domainId: 'billing' },
  ])
  expect(studioEventEffects({ type: 'chats' })).toEqual([{ type: 'invalidate-chats' }])
  // how far the Domains being read are, put as it is, then taken back once the last has landed
  expect(studioEventEffects({ type: 'index', index: { done: 3, total: 24 } })).toEqual([
    { type: 'put-index', index: { done: 3, total: 24 } },
  ])
  expect(studioEventEffects({ type: 'index', index: null })).toEqual([
    { type: 'put-index', index: null },
  ])
  // the repositories said something new: read again; a fast-forward moved code under the person
  expect(studioEventEffects({ type: 'repositories' })).toEqual([
    { type: 'invalidate-repositories' },
  ])
  expect(studioEventEffects({ type: 'repositories', updated: [] })).toEqual([
    { type: 'invalidate-repositories' },
  ])
  expect(studioEventEffects({ type: 'repositories', updated: ['billing'] })).toEqual([
    { type: 'invalidate-repositories' },
    { type: 'mark-refreshed', domainIds: ['billing'] },
  ])
})

test('live agent events merge directly and only terminal runs refresh history', () => {
  const event: AgentEvent = { id: 'e1', ts: '2026-08-28T00:00:00.000Z', kind: 'message', text: 'x' }
  expect(
    studioEventEffects({ type: 'agent-event', chatId: 'chat-1', runId: 'run-1', event }),
  ).toEqual([{ type: 'put-agent-event', chatId: 'chat-1', runId: 'run-1', event }])
  const context = { used: 10, size: 100 }
  expect(
    studioEventEffects({ type: 'agent-context', chatId: 'chat-1', runId: 'run-1', context }),
  ).toEqual([{ type: 'put-agent-context', chatId: 'chat-1', runId: 'run-1', context }])

  const run = (status: AgentRun['status']) =>
    ({ id: 'run-1', chatId: 'chat-1', status, events: [] }) as unknown as AgentRun
  const refresh: StudioEventEffect[] = [
    { type: 'invalidate-agent', chatId: 'chat-1' },
    { type: 'invalidate-chats' },
  ]
  expect(studioEventEffects({ type: 'agent-run', chatId: 'chat-1', run: run('running') })).toEqual([
    { type: 'synchronize-agent-run', run: run('running') },
    ...refresh,
  ])
  expect(
    studioEventEffects({ type: 'agent-run', chatId: 'chat-1', run: run('succeeded') }),
  ).toEqual([
    { type: 'synchronize-agent-run', run: run('succeeded') },
    ...refresh,
    { type: 'invalidate-agent-history', chatId: 'chat-1' },
  ])
})
