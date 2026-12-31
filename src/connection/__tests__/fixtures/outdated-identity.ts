/**
 * Subprocess fixture for outdated-identity.test.ts: a root identity exported from an Instance, and
 * used when the Instance publishes that key, another one, or does not answer. Each time the Kernel
 * refuses the credential with `code`.
 *
 * Env: ASTRALE_HOME (required). Stdout: what each command failed with, as JSON.
 */
import { issuer } from '@astrale-os/sdk/auth'
import { ResponseError } from '@astrale-os/sdk/client'
import { exportJWK, generateKeyPair, type JWK } from 'jose'

import type { ConnectionContext } from '../../session'

import { decodeIdentityExport, encodeIdentityExport, exportIdentity } from '../../../identity'
import { importIdentity } from '../../../identity/transfer'
import { DEFAULT_CONFIG } from '../../../lib/config'
import { withResolvedClientSession } from '../../session'

const generate = async (kid: string) => {
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true })
  return {
    privateJwk: { ...(await exportJWK(privateKey)), kid },
    publicJwk: { ...(await exportJWK(publicKey)), kid },
  }
}

let published: readonly JWK[] | undefined
const server = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch(request): Response {
    if (published === undefined) return new Response(null, { status: 503 })
    return new URL(request.url).pathname.endsWith('/jwks.json')
      ? Response.json({ keys: published })
      : Response.json({ issuer: kernel, jwks_uri: `${kernel}/.well-known/jwks.json` })
  },
})
const kernel = `http://127.0.0.1:${server.port}`
const target = { url: kernel, kernelIssuer: issuer.accept(kernel) }

const first = await generate('first')
const second = await generate('second')
await importIdentity(
  {
    version: 2,
    subject: 'instance-name',
    mode: 'local',
    issuer: kernel,
    registrations: {},
    ...first,
  },
  { name: 'demo-root' },
)
// The identity travels in a file as any other: its name says nothing about its key.
await importIdentity(
  await decodeIdentityExport(await encodeIdentityExport(await exportIdentity('demo-root'))),
  { name: 'copy-root' },
)

const refused = (as: string, code: number) =>
  withResolvedClientSession(
    target,
    { as },
    DEFAULT_CONFIG,
    async () => {
      throw new ResponseError(code as never, 'refused', 'inv-test' as never)
    },
    () => ({ context: { target } as unknown as ConnectionContext, close() {} }),
  ).catch((error: { code: unknown; message: string; hint?: string }) => ({
    code: error.code,
    message: error.message,
    hint: error.hint,
  }))

const results: Record<string, unknown> = { kernel }
published = [first.publicJwk]
results.current = await refused('copy-root', 2002)
published = [first.publicJwk, second.publicJwk]
results.both = await refused('copy-root', 2002)
published = [second.publicJwk]
results.changed = await refused('copy-root', 2002)
results.otherRefusal = await refused('copy-root', 2004)
published = undefined
results.offline = await refused('copy-root', 2002)
await server.stop(true)
console.log(JSON.stringify(results))
