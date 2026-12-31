import { describe, expect, test } from 'bun:test'

import { checkIssuerReachability, fetchKernelBehind } from '../meta'

const ISSUER = 'https://host.example/kernel/child'
const INVOCATION = `${ISSUER}/invoke`

describe('issuer reachability', () => {
  /** @evidence TEST-CLI-CONNECTION-PROBES-PINNED-ISSUER */
  test('probes OIDC discovery at the separately pinned issuer, not the invocation endpoint', async () => {
    const requests: string[] = []
    const fetch = async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input)
      requests.push(url)
      if (url === `${ISSUER}/.well-known/openid-configuration`) {
        return Response.json({
          issuer: ISSUER,
          jwks_uri: `${ISSUER}/.well-known/jwks.json`,
        })
      }
      if (url === `${ISSUER}/.well-known/jwks.json`) {
        return Response.json({ keys: [{ kid: 'bootstrap' }] })
      }
      return new Response(null, { status: 404 })
    }

    await expect(checkIssuerReachability(INVOCATION, ISSUER, fetch)).resolves.toEqual({
      issuer: ISSUER,
      keys: [{ kid: 'bootstrap' }],
    })
    expect(requests).toEqual([
      `${ISSUER}/.well-known/openid-configuration`,
      `${ISSUER}/.well-known/jwks.json`,
    ])
  })

  /** @evidence TEST-CLI-CONNECTION-REJECTS-DISCOVERY-ISSUER-MISMATCH */
  test('rejects discovery that contradicts the separately pinned issuer', async () => {
    const conflictingIssuer = 'https://attacker.example/kernel/child'
    const fetch = async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input)
      if (url.endsWith('/.well-known/openid-configuration')) {
        return Response.json({
          issuer: conflictingIssuer,
          jwks_uri: `${conflictingIssuer}/.well-known/jwks.json`,
        })
      }
      return Response.json({ keys: [{ kid: 'attacker' }] })
    }

    await expect(checkIssuerReachability(INVOCATION, ISSUER, fetch)).rejects.toMatchObject({
      code: 'ISSUER_UNREACHABLE',
    })
  })

  test('reports a JWKS document without a keys array as an unreachable issuer', async () => {
    for (const jwks of [{}, null, { keys: 'bootstrap' }]) {
      const fetch = async (input: RequestInfo | URL): Promise<Response> =>
        String(input).endsWith('/.well-known/openid-configuration')
          ? Response.json({ issuer: ISSUER, jwks_uri: `${ISSUER}/.well-known/jwks.json` })
          : Response.json(jwks)

      await expect(checkIssuerReachability(INVOCATION, ISSUER, fetch)).rejects.toMatchObject({
        code: 'ISSUER_UNREACHABLE',
      })
    }
  })
})

describe('the Kernel behind an address', () => {
  const KERNEL = 'https://four-words-of-kernel.astrale.cloud/api'
  const saying =
    (body: unknown, status = 200) =>
    async (input: RequestInfo | URL): Promise<Response> => {
      expect(String(input)).toBe('https://acme.astrale.cloud/auth/org')
      return Response.json(body, { status })
    }

  test('is the issuer a chosen name states', async () => {
    const fetch = saying({ organizationId: 'org_1', issuer: KERNEL })
    expect(await fetchKernelBehind('https://acme.astrale.cloud/api', fetch)).toBe(KERNEL)
  })

  test('is asked once more when the request is lost', async () => {
    let asked = 0
    const fetch = async () => {
      if (++asked === 1) throw new TypeError('connection reset')
      return Response.json({ issuer: KERNEL })
    }
    expect(await fetchKernelBehind('https://acme.astrale.cloud/api', fetch)).toBe(KERNEL)
    expect(asked).toBe(2)
  })

  test('is unknown when the address is the Kernel own, or states nothing usable', async () => {
    for (const fetch of [
      saying({ issuer: 'https://acme.astrale.cloud/api' }),
      saying({ organizationId: 'org_1' }),
      saying({ issuer: 'http://four-words-of-kernel.astrale.cloud/api' }),
      saying({ issuer: 'not a url' }),
      saying(null),
      saying({ issuer: KERNEL }, 404),
      async () => {
        throw new TypeError('unreachable')
      },
    ])
      expect(await fetchKernelBehind('https://acme.astrale.cloud/api', fetch)).toBeUndefined()
  })
})
