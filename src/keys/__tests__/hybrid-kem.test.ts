import { describe, expect, test } from 'bun:test'

import {
  acceptHybridRecipient,
  generateHybridRecipient,
  hybridRecipientKid,
  openHybrid,
  sealHybrid,
  supportsHybridKem,
} from '../hybrid-kem'

const LABEL = 'astrale.test.v1'

describe('hybrid X25519 + ML-KEM-1024 encryption', () => {
  /** @evidence TEST-CLI-KEYS-HYBRID-KEM */
  test('seals to one recipient, authenticates the header, and refuses any other recipient or label', async () => {
    expect(await supportsHybridKem()).toBe(true)
    const recipient = await generateHybridRecipient()
    const wire = JSON.parse(JSON.stringify(recipient.publicKey)) as unknown
    expect(await acceptHybridRecipient(wire)).toEqual(recipient.publicKey)
    expect(await hybridRecipientKid(recipient.publicKey)).toBe(recipient.publicKey.kid)
    await expect(
      acceptHybridRecipient({ ...recipient.publicKey, kid: 'A'.repeat(43) }),
    ).rejects.toThrow(/thumbprint/)
    await expect(acceptHybridRecipient({ ...recipient.publicKey, extra: true })).rejects.toThrow(
      /invalid/,
    )

    const plaintext = new TextEncoder().encode('root identity export')
    const jwe = await sealHybrid(recipient.publicKey, plaintext, {
      label: LABEL,
      header: { kid: recipient.publicKey.kid },
    })
    const parts = jwe.split('.')
    expect(parts).toHaveLength(5)
    expect(parts[1]).toBe('')

    const opened = await openHybrid(jwe, recipient, { label: LABEL })
    expect(new TextDecoder().decode(opened.plaintext)).toBe('root identity export')
    expect(opened.protectedHeader).toMatchObject({
      alg: 'X25519+ML-KEM-1024',
      enc: 'A256GCM',
      kid: recipient.publicKey.kid,
      epk: { kty: 'OKP', crv: 'X25519' },
      ek: expect.any(String),
    })

    const other = await generateHybridRecipient()
    await expect(openHybrid(jwe, other, { label: LABEL })).rejects.toThrow(/Could not open/)
    await expect(openHybrid(jwe, recipient, { label: 'astrale.test.v2' })).rejects.toThrow(
      /Could not open/,
    )
    const tampered = [
      parts[0],
      '',
      parts[2],
      parts[3]!.replace(/^./u, (c) => (c === 'A' ? 'B' : 'A')),
      parts[4],
    ].join('.')
    await expect(openHybrid(tampered, recipient, { label: LABEL })).rejects.toThrow(
      /Could not open/,
    )
  })
})
