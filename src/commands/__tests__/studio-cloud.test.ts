import { expect, test } from 'bun:test'

import type { ViewSessionRecord } from '../../lib/view/session'

import { AstraleError } from '../../errors'
import { CLOUD_STUDIO_VIEW, legacyLaunch, reusableSession } from '../studio-cloud'

const refusal = (run: () => unknown): AstraleError => {
  try {
    run()
  } catch (error) {
    if (error instanceof AstraleError) return error
    throw error
  }
  throw new Error('expected a refusal')
}

test('the cloud Studio is the Studio Domain View without the application menu', () => {
  expect(CLOUD_STUDIO_VIEW).toBe('/:studio.astrale.ai:view.builder')
})

test('an app and the detached child of --background still launch the local Studio', () => {
  expect(legacyLaunch(undefined, { embedded: true })).toBe('legacy')
  expect(legacyLaunch('./crm', { embedded: true })).toBe('legacy')
  expect(legacyLaunch('./crm', { detached: true, json: true })).toBe('legacy')
})

test('a flag of the local Studio names the legacy command that takes it', () => {
  const error = refusal(() => legacyLaunch('./crm', { background: true, at: 'crm/class/Customer' }))
  expect(error.code).toBe('INVALID_FLAG')
  expect(error.message).toContain('--background, --at belong to the local Studio')
  expect(error.hint).toBe('Run: astrale studio legacy ./crm --background --at')
})

test('a folder opens in the local Studio: the cloud Studio opens the instance', () => {
  const error = refusal(() => legacyLaunch('./crm', {}))
  expect(error.code).toBe('INVALID_ARGUMENT')
  expect(error.hint).toBe('Open the folder in the local Studio: astrale studio legacy ./crm')
})

test('nothing of the local Studio opens the cloud one', () => {
  expect(legacyLaunch(undefined, {})).toBeUndefined()
  expect(legacyLaunch(undefined, { json: true, instance: 'dx8-lab' })).toBeUndefined()
})

const session = (
  id: string,
  key: string,
  instance: string | undefined,
  identity: string | undefined,
): ViewSessionRecord =>
  ({
    id,
    pid: 1,
    port: 4400,
    nonce: 'n',
    pageUrl: `http://127.0.0.1:4400/s/${id}/`,
    view: { target: 'studio.astrale.ai', route: { key } },
    instance,
    identity,
    createdAt: '2026-12-23T10:00:00.000Z',
  }) as unknown as ViewSessionRecord

test("a second run opens the session already showing this instance's Studio as this account", () => {
  const sessions = [
    session('v-1', 'studio.astrale.ai:view.builder', 'dx8-lab', 'marc'),
    session('v-2', 'crm.example:view.dashboard', 'dx5-lab', 'marc'),
    session('v-3', 'studio.astrale.ai:view.builder', 'dx5-lab', 'marc'),
  ]
  expect(reusableSession(sessions, { instance: 'dx5-lab', identity: undefined })?.id).toBe('v-3')
  expect(reusableSession(sessions, { instance: 'dx8-lab', identity: 'marc' })?.id).toBe('v-1')
  expect(reusableSession(sessions, { instance: 'dx8-lab', identity: 'bot' })).toBeUndefined()
  expect(reusableSession(sessions, { instance: 'space', identity: undefined })).toBeUndefined()
})
