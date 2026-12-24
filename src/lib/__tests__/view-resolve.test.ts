import { NodeUnavailableError, ResponseError } from '@astrale-os/sdk/client'
import { Path } from '@astrale-os/sdk/graph/path'
import { describe, expect, mock, test } from 'bun:test'

import { pickCandidate, resolveDomainViews } from '../view/resolve'

const ORIGIN = 'crm.example'

/** A View its Domain declares, as the Session reads it from its Node. */
const declared = (name: string, origin = ORIGIN) => ({
  path: `/:${origin}:view.${name}`,
  domain: origin,
  placement: { href: `https://${origin}/ui/${name}`, handshake: 'shell' as const },
  issuer: `https://${origin}`,
})

/** A Session whose `view({ domain })` answers `views`, and whose entrypoint read `entry` settles. */
function sessionWith(views: readonly unknown[], entry: () => Promise<unknown>) {
  const view = mock(async (input: unknown) =>
    typeof input === 'object' && input !== null && 'domain' in input ? views : entry(),
  )
  const viewsFor = mock(async () => {
    throw new Error('View.resolve is deprecated and never read.')
  })
  return { ctx: { session: { view, viewsFor } } as never, view, viewsFor }
}

describe('resolveDomainViews', () => {
  test('reads the Views from their Nodes and the entrypoint through its Edge, never View.resolve', async () => {
    const home = declared('home')
    const { ctx, view, viewsFor } = sessionWith([declared('admin'), home], async () => home)

    const views = await resolveDomainViews(ctx, ORIGIN, { entrypoint: true })

    expect(view).toHaveBeenCalledWith({ domain: ORIGIN })
    expect(viewsFor).not.toHaveBeenCalled()
    expect(views.domain).toBe(`/:${ORIGIN}`)
    expect(views.candidates.map((candidate) => candidate.path)).toEqual([
      `/:${ORIGIN}:view.admin`,
      `/:${ORIGIN}:view.home`,
    ])
    expect(views.entrypoint?.route).toEqual({
      key: `${ORIGIN}:view.home`,
      href: `https://${ORIGIN}/ui/home`,
      handshake: 'shell',
      issuer: `https://${ORIGIN}`,
    })
  })

  test('keeps only the Views the Domain itself declares', async () => {
    const instance = { ...declared('board'), path: '@instance-view' }
    const { ctx } = sessionWith(
      [instance, declared('board', 'other.example'), declared('board')],
      async () => Promise.reject(new NodeUnavailableError(Path.domain(ORIGIN))),
    )

    const { candidates, entrypoint } = await resolveDomainViews(ctx, ORIGIN, { entrypoint: true })

    expect(candidates.map((candidate) => candidate.id)).toEqual([`${ORIGIN}:view.board`])
    expect(entrypoint).toBeUndefined()
  })

  test('answers no entrypoint when the Kernel denies its read, and fails on any other failure', async () => {
    const denied = sessionWith([declared('board')], async () =>
      Promise.reject(new ResponseError(2004 as never, 'Access denied', 'call-1' as never)),
    )
    const answer = await resolveDomainViews(denied.ctx, ORIGIN, { entrypoint: true })
    expect(answer.entrypoint).toBeUndefined()
    expect(answer.candidates).toHaveLength(1)

    const offline = sessionWith([declared('board')], async () =>
      Promise.reject(new Error('Kernel unavailable')),
    )
    await expect(resolveDomainViews(offline.ctx, ORIGIN, { entrypoint: true })).rejects.toThrow(
      'Kernel unavailable',
    )
  })

  test('reads the Views alone for a caller that needs no entrypoint', async () => {
    const { ctx, view } = sessionWith([declared('board')], async () => declared('board'))
    const answer = await resolveDomainViews(ctx, ORIGIN, { entrypoint: false })
    expect(answer.candidates).toHaveLength(1)
    expect(answer.entrypoint).toBeUndefined()
    expect(view.mock.calls).toEqual([[{ domain: ORIGIN }]])
  })
})

describe('pickCandidate', () => {
  test('never says a Domain publishes no View when the caller may only not see it', () => {
    let failure: unknown
    try {
      pickCandidate({ domain: `/:${ORIGIN}`, candidates: [] })
    } catch (error) {
      failure = error
    }
    expect(failure).toMatchObject({
      code: 'VIEW_NOT_FOUND',
      message: expect.stringContaining('This account sees no View of /:crm.example'),
      hint: expect.stringContaining("astrale view '/:crm.example:view.<name>'"),
    })
  })
})
