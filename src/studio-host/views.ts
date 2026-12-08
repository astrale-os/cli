/**
 * View sessions as Studio opens them through its host: the CLI's own `astrale view` owners, called
 * in the Studio server's process. Studio runs inside the exact CLI executable that launched it, so
 * calling them directly keeps the CLI's resolution, credentials and session semantics, without
 * paying for another executable's start on every request.
 */
import type { HostViews } from '@astrale-os/studio/host'

import type { ViewOpts } from '../commands/view'

import { InternalError } from '../errors'
import { notOwnerError } from '../lib/admin/ownership'
import { resetInstancesMemo } from '../lib/instance/bookmarks'
import { resolveViewOwnership } from '../lib/view/owner'
import { viewPathOf } from '../lib/view/resolve'
import { closeSession, listSessions } from '../lib/view/session'

const RELEASE_TIMEOUT_MS = 2_000

export const views = {
  async ownership(instance, timeoutMs) {
    resetInstancesMemo()
    const { ownership } = await resolveViewOwnership({
      instance,
      timeout: String(timeoutMs),
      ci: true,
    })
    return ownership
  },

  refusal: (ownership) => notOwnerError(ownership).message,

  async open(input) {
    // The Studio E2E server can boot directly, before the CLI has generated its embedded Viewer
    // archive. Load the command owner only when a View is actually opened; the module then remains
    // cached in this long-lived process for every subsequent launch.
    const { resolveSession, startViewSession } = await import('../commands/view')
    resetInstancesMemo()
    const timeout = String(input.timeoutMs)
    const options: ViewOpts = {
      instance: input.instance,
      timeout,
      allowIdentity: input.allowIdentity ? [...input.allowIdentity] : undefined,
      ...(input.owner === undefined
        ? {}
        : { owner: { instance: input.owner, admin: { timeout, ci: true } } }),
      ...(input.idleMs === undefined ? {} : { idleMs: input.idleMs }),
      open: false,
      json: true,
      ci: true,
      serveRuntime: input.serveRuntime,
    }
    const { view } = await resolveSession(input.viewPath, options)
    if (!view) throw new InternalError('View resolution completed without a selected view')
    return startViewSession(view, options)
  },

  /**
   * Studio owns the page it mounted, not the session: the session server drops that page and shuts
   * down only once no page is left, so a View the operator opened in its own tab survives the
   * dialog it came from. A server that cannot answer is already past releasing, and falls back to
   * the close `astrale view --close` performs.
   */
  async release(sessionId, page) {
    const session = (await listSessions()).find((candidate) => candidate.id === sessionId)
    if (!session) return
    try {
      const response = await fetch(`${session.pageUrl}release`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-astrale-view-host': '1' },
        body: JSON.stringify(page === undefined ? {} : { page }),
        signal: AbortSignal.timeout(RELEASE_TIMEOUT_MS),
      })
      if (response.ok) return
    } catch {
      // Unreachable or wedged; the hard close below is the remaining lever.
    }
    await closeSession(session)
  },

  path: viewPathOf,
} satisfies HostViews
