import type { CommandDefinition } from '../../program/index'

import { readIdentities } from '../../identity/index'
import { ACCOUNT_ACTIVATION_WARNINGS, activateLoggedInAccount } from '../../lib/admin/activation'
import { loginViaIdp, type LoginFlowOpts } from '../../lib/idp/login'
import { type IdpSession } from '../../lib/idp/provider'
import { mailbox } from '../../lib/terminal/format'
import { log } from '../../lib/terminal/log'
import { isMachine, output, RAW_OUTPUT_OPTIONS } from '../../lib/terminal/output'

type LoginOpts = LoginFlowOpts & {
  raw?: boolean
  json?: boolean
}

export default {
  name: 'login',
  description: 'Authenticate with an IdP and store an IdP-backed identity',
  options: [
    { flags: '--idp <name>', description: 'IdP registry name (defaults when exactly one exists)' },
    { flags: '--name <name>', description: 'Local identity name to create/update' },
    {
      flags: '--email <email>',
      description: 'Account to sign in; any other is refused and nothing is saved',
    },
    { flags: '--scope <scope>', description: 'OAuth scope override' },
    { flags: '--audience <audience>', description: 'OAuth audience/resource parameter' },
    { flags: '--client-id <id>', description: 'OAuth client ID override' },
    { flags: '--client-secret-env <name>', description: 'Env var containing the client secret' },
    { flags: '--client-credentials', description: 'Use OAuth client_credentials grant' },
    {
      flags: '--device',
      description: 'Sign in with a link and a code, from any browser (default outside a terminal)',
    },
    {
      flags: '--code <code>',
      description: 'Exchange an authorization code instead of device auth',
    },
    { flags: '--redirect-uri <url>', description: 'Redirect URI for authorization-code exchange' },
    {
      flags: '--code-verifier <value>',
      description: 'PKCE verifier for authorization-code exchange',
    },
    {
      flags: '--replace',
      description: 'Let --name change account (without it, a name keeps the account it holds)',
    },
    { flags: '--use', description: 'Make it the default identity (the first one is)' },
    { flags: '--no-use', description: 'Leave the default identity as it is' },
    ...RAW_OUTPUT_OPTIONS,
  ],
  afterHelpText: `
Examples:
  $ astrale auth login --idp workos --device
  $ astrale auth login --email lea@acme.com --name acme
  $ astrale auth login --idp workos --client-credentials \\
      --client-secret-env WORKOS_CLIENT_SECRET --audience https://api.example.com
  $ astrale auth login --idp workos --code <code> --redirect-uri http://127.0.0.1:8787/callback

Notes:
  Each account keeps its own session here, apart from the browser's. In a
  terminal, the sign-in page opens in your browser on the account to sign in.
  Over SSH, in a container or for an agent, a link and a code are printed
  instead: that page takes the browser's current account, so another account
  than the expected one is refused afterwards.
  Without --email or --name, a terminal lists your accounts. Elsewhere --email
  is required once an account is signed in on this machine.
  Adding an account, or signing in again, leaves the default identity as it
  is: switch with --use, or later with astrale use <name|email>. Token values are
  cached locally for credential resolution but are never printed.
  A WorkOS user login also completes the access an administrator prepared for
  this account on Astrale Admin, such as a Fleet invitation, and warns when
  the account has no access to Admin. Login succeeds even when Admin cannot be
  reached; run it again later to complete access.
`,
  action: async (opts: LoginOpts) => {
    const before = (await readIdentities()).default
    const { session, identityName, idpName, profile } = await loginViaIdp(opts)
    const current = (await readIdentities()).default
    const adminAccess = await activateLoggedInAccount({
      identityName,
      idpName,
      clientCredentials: opts.clientCredentials,
    })

    if (isMachine(opts)) {
      output(
        {
          ...publicSession(session),
          profile,
          ...(adminAccess ? { admin_access: adminAccess } : {}),
        },
        opts,
      )
      return
    }

    log.success(`Logged in as "${identityName}" via IdP "${idpName}"`)
    if (profile) log.dim(`  account: ${mailbox(profile)}`)
    log.dim(`  subject: ${session.subject}`)
    if (current !== before && before !== '')
      log.info(`Commands now run as "${current}" by default (was "${before}")`)
    else if (current !== identityName)
      log.info(`Commands still run as "${current}". To switch: astrale use ${identityName}`)
    if (adminAccess && adminAccess !== 'ready') log.warn(ACCOUNT_ACTIVATION_WARNINGS[adminAccess])
  },
} satisfies CommandDefinition

function publicSession(session: IdpSession): Record<string, unknown> {
  return {
    identity: session.identity,
    idp: session.idp,
    issuer: session.issuer,
    subject: session.subject,
    audience: session.audience,
    token_type: session.token_type,
    scope: session.scope,
    expires_at: session.expires_at,
    has_access_token: !!session.access_token,
    has_id_token: !!session.id_token,
    has_refresh_token: !!session.refresh_token,
    updatedAt: session.updatedAt,
  }
}
