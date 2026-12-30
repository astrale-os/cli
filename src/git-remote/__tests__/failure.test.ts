import { ResponseError } from '@astrale-os/sdk/client'
import { describe, expect, test } from 'bun:test'

import { AstraleError } from '../../errors'
import { gitFailure } from '../failure'

const context = {
  instanceUrl: 'https://marc.eu.astrale.ai',
  path: '/:repositories.astrale.app~"repositories.astrale.app:class.repository"(domains)',
}
const kernel = (code: number) => new ResponseError(code as never, 'refused', 'invocation' as never)

describe('gitFailure words each failure for a person running git', () => {
  test('signed out: run astrale login', () => {
    for (const error of [
      kernel(2001),
      kernel(2003),
      new AstraleError('NO_IDENTITY', 'No default identity.', 'Run: astrale identity list'),
      new AstraleError('X', 'IdP session expired', 'Run: astrale auth login --name me'),
    ]) {
      const failure = gitFailure(error, context)
      expect(failure.kind).toBe('signed-out')
      expect(failure.message).toBe(
        'You are not signed in to marc.eu.astrale.ai. Run `astrale auth login`, then try again.',
      )
    }
  })

  test('no access says who shares the repository, for reading or for writing', () => {
    expect(gitFailure(kernel(2004), context).message).toBe(
      'Your account cannot read this repository on marc.eu.astrale.ai. Ask someone who administers it to share it with you.',
    )
    const notWritable = Object.assign(kernel(4001), {
      reason: { code: 'REPOSITORY_NOT_WRITABLE', details: {} },
    })
    for (const failure of [
      gitFailure(notWritable, context),
      gitFailure(kernel(2004), { ...context, service: 'receive-pack' }),
    ]) {
      expect(failure.kind).toBe('no-access')
      expect(failure.message).toBe(
        'Your account cannot push to this repository on marc.eu.astrale.ai. Ask someone who administers it to share it with you for writing.',
      )
    }
  })

  test('repository not found names the path', () => {
    const failure = gitFailure(kernel(3002), context)
    expect(failure.kind).toBe('not-found')
    expect(failure.message).toContain(
      `Repository not found, or your account cannot see it: ${context.path}`,
    )
    // The Kernel answers a hidden repository as a missing one: say what to ask for, and who asked.
    expect(failure.message).toContain('ask someone who administers it to share it with you')
    expect(failure.message).toContain("the Studio's builder role")
    expect(gitFailure(kernel(3002), { ...context, account: 'lea@acme.com' }).message).toContain(
      'or your account (lea@acme.com) cannot see it',
    )
    // A `domains` repository is missing until the Studio is first opened: say how to get it.
    expect(failure.message).toContain('open https://marc.eu.astrale.ai/builder once')
  })

  test('a missing Repositories Domain says which app to install', () => {
    const withReason = (code: string) =>
      Object.assign(kernel(3002), { reason: { code, details: {} } })
    for (const error of [
      kernel(3001),
      withReason('DOMAIN_NOT_INSTALLED'),
      // What the Kernel answers when a session opens for a Domain the instance does not have.
      Object.assign(kernel(1003), {
        reason: { code: 'SCHEMA_NOT_FOUND', details: { origin: 'repositories.astrale.app' } },
      }),
      new AstraleError('DOMAIN_NOT_INSTALLED', 'Not installed.'),
    ]) {
      const failure = gitFailure(error, context)
      expect(failure.kind).toBe('not-installed')
      expect(failure.message).toContain('has no Repositories app (repositories.astrale.app)')
    }
    const storage = gitFailure(withReason('REPOSITORY_STORAGE_UNAVAILABLE'), context)
    expect(storage.kind).toBe('storage-unavailable')
    expect(storage.message).toContain('tell the Astrale team')
  })

  test('a GitHub repository names who decides on GitHub, never a role of the instance', () => {
    const refused = (code: string) =>
      gitFailure(Object.assign(kernel(3002), { reason: { code, details: {} } }), context)
    const lost = refused('GITHUB_ACCESS_LOST')
    expect(lost.code).toBe('GIT_GITHUB_ACCESS')
    expect(lost.message).toBe(
      'marc.eu.astrale.ai has no access to this GitHub repository. Someone who administers it on GitHub gives the access at https://console.astrale.ai/github, then try again.',
    )
    const readOnly = refused('GITHUB_READ_ONLY')
    expect(readOnly.code).toBe('GIT_GITHUB_READ_ONLY')
    expect(readOnly.message).toContain('or it is archived on GitHub')
    expect(refused('GITHUB_UNAVAILABLE').message).toStartWith('GitHub does not answer')
  })

  test('a push over the request limit is too large', () => {
    expect(gitFailure(kernel(4003), context).message).toContain('at most 64 MB')
  })

  test('a credential that ends while a push is sent does not ask to sign in again', () => {
    const push = { ...context, service: 'receive-pack' } as const
    expect(gitFailure(kernel(2003), { ...push, phase: 'exchange' }).kind).toBe('too-slow')
    expect(gitFailure(kernel(2003), { ...push, phase: 'advertise' }).kind).toBe('signed-out')
  })

  test('a push of unknown outcome is not said to have failed to arrive', () => {
    for (const error of [kernel(5002), new Error('The operation timed out.')]) {
      const push = gitFailure(error, { ...context, service: 'receive-pack', phase: 'exchange' })
      expect(push.kind).toBe('unavailable')
      expect(push.message).toBe(
        'marc.eu.astrale.ai did not confirm this push, which may have arrived. Run `git fetch` and look for your commits before you push again. A push has five minutes: if yours is large, push fewer commits at a time.',
      )
    }
  })

  test('anything else says the repository could not be reached, with its cause', () => {
    const failure = gitFailure(new Error('socket hang up'), context)
    expect(failure.kind).toBe('unavailable')
    expect(failure.message).toBe(
      'Astrale could not reach the repository on marc.eu.astrale.ai: socket hang up',
    )
  })
})
