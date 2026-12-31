import { ResponseError } from '@astrale-os/sdk/client'
import { describe, expect, mock, test } from 'bun:test'
import {
  calculateJwkThumbprint,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  jwtVerify,
  type JWK,
} from 'jose'

import type { IdentityExport, RootIdentityRecipientContext } from '../../identity'

import { IssuerUnreachableError } from '../../errors'
import { importInstanceRootIdentity } from '../instance/root-identity'

const recipient = {
  recipient: {
    kty: 'EC',
    crv: 'P-256',
    x: 'x'.repeat(43),
    y: 'y'.repeat(43),
    kid: 'r'.repeat(43),
  },
  privateKey: {} as CryptoKey,
} satisfies RootIdentityRecipientContext

const instance = {
  id: '@admin-instance',
  slug: 'demo',
  url: 'https://demo.example.test/api',
  issuer: 'https://demo.example.test/api',
  state: 'ready',
} as const

const transfer = {
  format: 'astrale.instance-root-transfer',
  version: 1,
  requestId: 'request-1',
  instance: instance.id,
  issuer: instance.issuer,
  subject: 's'.repeat(43),
  recipientThumbprint: recipient.recipient.kid,
  jwe: 'a.b.c.d.e',
} as const

const pair = async (kid: string) => {
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true })
  return {
    privateJwk: { ...(await exportJWK(privateKey)), alg: 'ES256', kid },
    publicJwk: { ...(await exportJWK(publicKey)), alg: 'ES256', kid },
  }
}

const envelope: IdentityExport = {
  version: 2,
  subject: transfer.subject,
  mode: 'local',
  kid: 'kernel-key',
  issuer: instance.issuer,
  registrations: {},
  ...(await pair('kernel-key')),
}

describe('Instance root identity import', () => {
  /** An import whose every boundary answers for a ready, live Instance unless overridden. */
  const importing = (
    overrides: Partial<Parameters<typeof importInstanceRootIdentity>[3]> = {},
    options: Parameters<typeof importInstanceRootIdentity>[2] = {},
  ) =>
    importInstanceRootIdentity({}, 'demo', options, {
      createRecipient: async () => recipient,
      retrieve: async () => ({ instance, transfer }),
      decode: async () => envelope,
      readIdentities: async () => ({ default: '', identities: {} }),
      importIdentity: async () => ({
        subject: envelope.subject,
        createdAt: '2026-09-02T00:00:00.000Z',
      }),
      checkIssuer: async () => ({ issuer: instance.issuer, keys: [envelope.publicJwk] }),
      kernelKnows: async () => true,
      clearCaches: async () => {},
      ...overrides,
    })

  test('installs the canonical identity, verifies live publication, and preserves owner bookmark auth', async () => {
    const importIdentity = mock(async () => ({
      subject: envelope.subject,
      createdAt: '2026-09-02T00:00:00.000Z',
      source: 'key' as const,
      mode: 'local' as const,
      issuer: envelope.issuer,
    }))
    const bookmark = mock(async () => ({ key: 'demo.example.test', entry: { url: instance.url } }))
    const clearCaches = mock(async () => {})

    const result = await importing({
      retrieve: async () => ({ instance, transfer, ownerIdentity: 'workos-owner' }),
      decode: async (_transfer, _recipient, scope) => {
        expect(scope).toEqual({
          instance: instance.id,
          issuer: instance.issuer,
          requestId: transfer.requestId,
          recipientThumbprint: recipient.recipient.kid,
          subject: transfer.subject,
        })
        return envelope
      },
      readIdentities: async () => ({
        default: 'workos-owner',
        identities: { 'demo-root': { subject: 'stale', createdAt: 'yesterday' } },
      }),
      importIdentity,
      bookmark,
      clearCaches,
    })

    expect(result).toMatchObject({ name: 'demo-root', replaced: true, verification: 'live-jwks' })
    expect(importIdentity).toHaveBeenCalledWith(envelope, {
      name: 'demo-root',
      issuer: instance.issuer,
      replace: true,
    })
    expect(clearCaches).toHaveBeenCalledTimes(1)
    expect(bookmark).toHaveBeenCalledWith({
      slug: 'demo',
      url: instance.url,
      defaultIdentity: 'workos-owner',
      activateWhenEmpty: false,
    })
  })

  /** A live Instance: the keys it publishes, and the one name it accepts their signatures under. */
  const live = (name: string, keys: readonly JWK[]) => ({
    checkIssuer: async () => ({ issuer: instance.issuer, keys: [...keys] }),
    kernelKnows: async (kernel: string, credential: string) =>
      jwtVerify(credential, createLocalJWKSet({ keys: [...keys] }), {
        issuer: kernel,
        audience: kernel,
        subject: name,
      }).then(
        () => true,
        () => false,
      ),
  })

  test('imports the key and the name the live Instance has, whether or not the name is its fingerprint', async () => {
    const other = await pair('other-key')
    const fingerprint = await calculateJwkThumbprint(envelope.publicJwk, 'sha256')
    for (const subject of [fingerprint, await calculateJwkThumbprint(other.publicJwk), 'root']) {
      const result = await importing({
        decode: async () => ({ ...envelope, subject }),
        ...live(subject, [other.publicJwk, envelope.publicJwk]),
      })
      expect(result.verification).toBe('live-jwks')
    }
  })

  test('installs nothing under the name of another Instance, or with a key this one does not publish', async () => {
    const importIdentity = mock(async () => ({ subject: '', createdAt: '' }))
    for (const [answers, message] of [
      [live('another-name', [envelope.publicJwk]), 'does not accept the name'],
      [live(envelope.subject, [(await pair('kernel-key')).publicJwk]), 'does not publish'],
    ] as const) {
      await expect(importing({ importIdentity, ...answers })).rejects.toMatchObject({
        code: 'INVALID_ROOT_IDENTITY_TRANSFER',
        message: expect.stringContaining(message),
      })
    }
    expect(importIdentity).not.toHaveBeenCalled()
  })

  test('falls back to the authenticated Host transfer while a ready issuer is offline', async () => {
    const offline = async () => {
      throw new IssuerUnreachableError(instance.issuer)
    }
    const result = await importing({ checkIssuer: offline }, { bookmark: false })
    expect(result.verification).toBe('host-sealed')
  })

  test('asks for the hybrid transfer first and falls back to P-256 only when Admin refuses the recipient', async () => {
    const hybrid = {
      recipient: {
        alg: 'X25519+ML-KEM-1024',
        x25519: { kty: 'OKP', crv: 'X25519', x: 'x'.repeat(43) },
        mlkem: { kty: 'AKP', alg: 'ML-KEM-1024', pub: 'p'.repeat(2091) },
        kid: 'h'.repeat(43),
      },
      privateKey: { x25519: {} as CryptoKey, mlkem: {} as CryptoKey },
    } satisfies RootIdentityRecipientContext
    const createRecipient = mock(async (format?: 'hybrid' | 'classic') =>
      format === 'classic' ? recipient : hybrid,
    )
    const refusal = new ResponseError(1003 as never, 'VALIDATION_ERROR', 'inv-test' as never)
    const retrieve = mock(async (_options: unknown, _identifier: string, sent: { kid: string }) => {
      if (sent.kid === hybrid.recipient.kid) throw refusal
      return { instance, transfer }
    })
    const warn = mock(() => {})
    await importing({ createRecipient, retrieve, warn })
    expect(createRecipient.mock.calls).toEqual([[], ['classic']])
    expect(retrieve).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalledTimes(1)

    const denied = new ResponseError(2004 as never, 'ACCESS_DENIED', 'inv-test' as never)
    await expect(
      importing({
        createRecipient: async () => hybrid,
        retrieve: async () => {
          throw denied
        },
      }),
    ).rejects.toBe(denied)
  })
})
