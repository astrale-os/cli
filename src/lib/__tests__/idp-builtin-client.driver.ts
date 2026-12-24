/**
 * Subprocess driver for idp-builtin-client.test.ts: the IdP registry and the sessions resolve their
 * paths through the import-time ASTRALE_HOME, so each scenario runs in a fresh process.
 *
 * Usage: bun idp-builtin-client.driver.ts config|refresh|login
 * Stdout: one JSON line.
 */
import { loginViaIdp } from '../idp/login'
import { readIdpConfigOrBuiltin, readIdpSession, refreshSession } from '../idp/provider'

const scenario = process.argv[2]

if (scenario === 'config') {
  const idp = await readIdpConfigOrBuiltin('workos')
  process.stdout.write(JSON.stringify({ clientId: idp.client.client_id }) + '\n')
} else if (scenario === 'refresh') {
  const session = await readIdpSession('alice')
  const { session: next } = await refreshSession('alice', session!)
  process.stdout.write(JSON.stringify({ clientId: next.clientId }) + '\n')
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
