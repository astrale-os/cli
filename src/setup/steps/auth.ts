import type { SetupContext, SetupStep } from '../types'

import { ACCOUNT_ACTIVATION_WARNINGS, activateLoggedInAccount } from '../../lib/admin/activation'
import { loginViaIdp } from '../../lib/idp/login'
import { readLocalStatus } from '../../lib/local-status'
import { mailbox } from '../../lib/terminal/format'
import { log } from '../../lib/terminal/log'

const FIX = 'astrale auth login'

/**
 * Step 1 — a WorkOS-backed identity with a cached session. Provisioning an
 * instance requires an `idp` identity (not the local seed key), and stale
 * access tokens refresh on the first command when a refresh token is cached.
 */
export const authStep: SetupStep = {
  id: 'auth',
  title: 'Sign in',
  group: 'connect',

  async detect() {
    const { identity } = await readLocalStatus()
    if (!identity || identity.source !== 'idp') {
      return { state: 'gap', summary: 'Not signed in', fixHint: FIX }
    }
    const session = identity.session
    if (!session || !session.cached) {
      return { state: 'gap', summary: `No cached token for "${identity.name}"`, fixHint: FIX }
    }
    if (session.requiresLogin) {
      return {
        state: 'gap',
        summary: `Session for "${identity.name}" requires login`,
        fixHint: FIX,
      }
    }
    return {
      state: 'satisfied',
      summary: `Signed in as ${identity.name}`,
      detail: identity.subject,
    }
  },

  async ensure(ctx: SetupContext) {
    const detection = await authStep.detect(ctx)
    if (detection.state === 'satisfied') {
      log.success(detection.summary)
      return 'unchanged'
    }

    log.step('Sign in with your Astrale account (your browser opens, or a URL + code appears) …')
    // A lapsed session is renewed for the account it holds, never for the browser's current one.
    const { identity } = await readLocalStatus()
    const login = await loginViaIdp({
      use: true,
      ...(identity?.source === 'idp' ? { name: identity.name } : {}),
    })
    log.success(`Signed in as "${login.identityName}"`)
    if (login.profile) log.dim(`  account: ${mailbox(login.profile)}`)
    // Setup records its Admin target in a later step; activate on the one it was given now.
    const access = await activateLoggedInAccount(login, {
      admin: ctx.opts.admin,
      adminUrl: ctx.opts.adminUrl,
      domainIssuer: ctx.opts.domainIssuer,
    })
    if (access && access !== 'ready') log.warn(ACCOUNT_ACTIVATION_WARNINGS[access])
    return 'fixed'
  },
}
