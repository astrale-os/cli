import * as auth from '@astrale-os/sdk/auth'
import { mock } from 'bun:test'

import * as connection from '../../../../connection/index'
import { AstraleError } from '../../../../errors'

// The SDK as a release that accepts ML-DSA public keys, or as one that does not. Module
// replacement stays in this subprocess; key generation and both commands are real.
const accepts = process.argv[2] === 'accepts'
const { acceptPublic } = auth.jwk
mock.module('@astrale-os/sdk/auth', () => ({
  ...auth,
  jwk: {
    ...auth.jwk,
    acceptPublic(input: { readonly kty?: unknown }) {
      if (input.kty !== 'AKP') return acceptPublic(input)
      if (accepts) return input
      throw new Error('Expected an asymmetric public JWK')
    },
  },
}))
let connected = 0
mock.module('../../../../connection/index', () => ({
  ...connection,
  async runKernelCommand() {
    connected += 1
  },
}))

const { default: create } = await import('../../create')
const { default: register } = await import('../../register')

await create.action('plain', { json: true })
await create.action('asked', { json: true, algorithm: 'ML-DSA-87' })
for (const name of ['plain', 'asked']) {
  const before = connected
  const refusal = await register.action(name, { node: '@existing-user', json: true }).then(
    () => null,
    (error: unknown) => (error instanceof AstraleError ? error.code : String(error)),
  )
  console.log(JSON.stringify({ name, connected: connected - before, refusal }))
}
