import { describe, expect, test } from 'bun:test'
import { calculateJwkThumbprint, CompactEncrypt, exportJWK, generateKeyPair, importJWK } from 'jose'

import type { RootIdentityTransfer } from '../../admin/instance'

import { sealHybrid } from '../../keys/hybrid-kem'
import {
  createRootIdentityRecipient,
  decodeRootIdentityTransfer,
  isHybridRecipient,
  ROOT_TRANSFER_HYBRID_LABEL,
  type RootIdentityHybridRecipientContext,
} from '../root-transfer'

describe('Instance root identity transfer', () => {
  test.each([
    { name: 'the fingerprint of its key', named: undefined },
    { name: 'another one', named: 'instance-name' },
  ])('decrypts a version 1 Host-sealed export whose name is $name', async ({ named }) => {
    const recipient = await createRootIdentityRecipient('classic')
    if (isHybridRecipient(recipient)) throw new Error('expected a classic recipient')
    const signing = await generateKeyPair('ES256', { extractable: true })
    const privateJwk = await exportJWK(signing.privateKey)
    const publicJwk = await exportJWK(signing.publicKey)
    publicJwk.kid = privateJwk.kid = 'kernel-signing-key'
    const subject = named ?? (await calculateJwkThumbprint(publicJwk, 'sha256'))
    const scope = {
      instance: '@admin-instance',
      issuer: 'https://demo.example.test/api',
      requestId: 'request-1',
      recipientThumbprint: recipient.recipient.kid,
      subject,
    }
    const plaintext = new TextEncoder().encode(
      JSON.stringify({
        version: 1,
        subject,
        mode: 'local',
        kid: publicJwk.kid,
        issuer: scope.issuer,
        privateJwk,
        publicJwk,
      }),
    )
    const jwe = await new CompactEncrypt(plaintext)
      .setProtectedHeader({
        alg: 'ECDH-ES+A256KW',
        enc: 'A256GCM',
        typ: 'astrale.instance-root-transfer+jwe',
        cty: 'astrale.identity-export+json',
        version: 1,
        requestId: scope.requestId,
        instance: '@host-instance',
        binding: scope.instance,
        issuer: scope.issuer,
        kid: recipient.recipient.kid,
      })
      .encrypt(await importJWK(recipient.recipient, 'ECDH-ES+A256KW'))
    const transfer: RootIdentityTransfer = {
      format: 'astrale.instance-root-transfer',
      version: 1,
      requestId: scope.requestId,
      instance: scope.instance,
      issuer: scope.issuer,
      subject,
      recipientThumbprint: recipient.recipient.kid,
      jwe,
    }

    await expect(decodeRootIdentityTransfer(transfer, recipient, scope)).resolves.toMatchObject({
      subject,
      mode: 'local',
      issuer: scope.issuer,
      privateJwk: { d: expect.any(String) },
      publicJwk: { x: expect.any(String), y: expect.any(String) },
    })
    await expect(
      decodeRootIdentityTransfer(
        { ...transfer, instance: '@other-admin-instance' },
        recipient,
        scope,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_ROOT_IDENTITY_TRANSFER' })
    // The name announced beside the sealed export must be the one sealed in it.
    const other = 'name-of-another-instance'
    await expect(
      decodeRootIdentityTransfer({ ...transfer, subject: other }, recipient, {
        ...scope,
        subject: other,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_ROOT_IDENTITY_TRANSFER' })
  })

  test('decrypts a version 2 hybrid X25519 + ML-KEM-1024 transfer of an ML-DSA-87 root key', async () => {
    const recipient = await createRootIdentityRecipient()
    expect(isHybridRecipient(recipient)).toBe(true)
    const hybrid = recipient as RootIdentityHybridRecipientContext
    expect(hybrid.recipient).toMatchObject({
      alg: 'X25519+ML-KEM-1024',
      x25519: { kty: 'OKP', crv: 'X25519' },
      mlkem: { kty: 'AKP', alg: 'ML-KEM-1024' },
    })
    expect(hybrid.recipient.kid).toMatch(/^[A-Za-z0-9_-]{43}$/u)

    const signing = await generateKeyPair('ML-DSA-87', { extractable: true })
    const privateJwk = await exportJWK(signing.privateKey)
    const publicJwk = await exportJWK(signing.publicKey)
    publicJwk.kid = privateJwk.kid = 'kernel-signing-key'
    const subject = await calculateJwkThumbprint(publicJwk, 'sha256')
    const scope = {
      instance: '@admin-instance',
      issuer: 'https://demo.example.test/api',
      requestId: 'request-2',
      recipientThumbprint: hybrid.recipient.kid,
      subject,
    }
    const header = {
      typ: 'astrale.instance-root-transfer+jwe',
      cty: 'astrale.identity-export+json',
      version: 2,
      requestId: scope.requestId,
      instance: '@host-instance',
      binding: scope.instance,
      issuer: scope.issuer,
      kid: hybrid.recipient.kid,
    }
    const plaintext = new TextEncoder().encode(
      JSON.stringify({
        version: 1,
        subject,
        mode: 'local',
        kid: publicJwk.kid,
        issuer: scope.issuer,
        privateJwk,
        publicJwk,
      }),
    )
    const jwe = await sealHybrid(hybrid.recipient, plaintext, {
      label: ROOT_TRANSFER_HYBRID_LABEL,
      header,
    })
    const transfer: RootIdentityTransfer = {
      format: 'astrale.instance-root-transfer',
      version: 2,
      requestId: scope.requestId,
      instance: scope.instance,
      issuer: scope.issuer,
      subject,
      recipientThumbprint: hybrid.recipient.kid,
      jwe,
    }

    await expect(decodeRootIdentityTransfer(transfer, recipient, scope)).resolves.toMatchObject({
      subject,
      privateJwk: { kty: 'AKP', alg: 'ML-DSA-87', priv: expect.any(String) },
    })
    // A version 1 answer to a hybrid recipient is a downgrade and is refused.
    await expect(
      decodeRootIdentityTransfer({ ...transfer, version: 1 }, recipient, scope),
    ).rejects.toMatchObject({ code: 'INVALID_ROOT_IDENTITY_TRANSFER' })
    // Another label (protocol or version) derives another key.
    const relabeled = await sealHybrid(hybrid.recipient, plaintext, { label: 'other', header })
    await expect(
      decodeRootIdentityTransfer({ ...transfer, jwe: relabeled }, recipient, scope),
    ).rejects.toMatchObject({ code: 'INVALID_ROOT_IDENTITY_TRANSFER' })
    // The header is authenticated: a changed binding fails decryption.
    const [encodedHeader, ...rest] = jwe.split('.')
    const changed = JSON.parse(atob(encodedHeader!.replaceAll('-', '+').replaceAll('_', '/')))
    const forged = [
      btoa(JSON.stringify({ ...changed, requestId: 'request-3' }))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(/=+$/u, ''),
      ...rest,
    ].join('.')
    await expect(
      decodeRootIdentityTransfer({ ...transfer, jwe: forged }, recipient, {
        ...scope,
        requestId: 'request-3',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_ROOT_IDENTITY_TRANSFER' })
  })
})
