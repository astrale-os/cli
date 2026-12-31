/**
 * Subprocess driver for idp-builtin-client.test.ts: the IdP registry and the sessions resolve their
 * paths through the import-time ASTRALE_HOME, so each scenario runs in a fresh process.
 *
 * Usage: bun idp-builtin-client.driver.ts config|refresh|login
 * Stdout: one JSON line.
 */
import { loginViaIdp } from '../idp/login'
import {
  classifyRefreshFailure,
  IdpSessionRetiredError,
  readIdpConfigOrBuiltin,
  readIdpSession,
  refreshSession,
} from '../idp/provider'

const scenario = process.argv[2]

if (scenario === 'config') {
  const idp = await readIdpConfigOrBuiltin('workos')
  process.stdout.write(JSON.stringify({ clientId: idp.client.client_id }) + '\n')
} else if (scenario === 'refresh') {
  const session = await readIdpSession('alice')
  const outcome = await refreshSession('alice', session!).then(
    ({ session: next }) => ({ clientId: next.clientId }),
    (error: unknown) => {
      if (!(error instanceof IdpSessionRetiredError)) throw error
      const { code, hint } = error
      return { code, hint, classification: classifyRefreshFailure(error) }
    },
  )
  process.stdout.write(JSON.stringify(outcome) + '\n')
} else if (scenario === 'login') {
  const { session } = await loginViaIdp({
    idp: 'workos',
    name: 'alice',
    code: 'code-1',
    redirectUri: 'http://127.0.0.1:8787/callback',
    use: false,
  })
  process.stdout.write(JSON.stringify({ clientId: session.clientId }) + '\n')
} else {
  throw new Error(`Unknown scenario: ${scenario}`)
}
