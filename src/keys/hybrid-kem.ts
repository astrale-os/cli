/**
 * Hybrid post-quantum public-key encryption: X25519 + ML-KEM-1024 (FIPS 203), combined by
 * HKDF-SHA-384 into one AES-256-GCM key. Either shared secret alone keeps the content secret:
 * an attacker must break both X25519 and ML-KEM-1024.
 *
 * Wire format (a JWE compact serialization with an empty encrypted-key segment):
 *
 *   BASE64URL(header) . "" . BASE64URL(iv) . BASE64URL(ciphertext) . BASE64URL(tag)
 *
 * The protected header carries `alg: "X25519+ML-KEM-1024"`, `enc: "A256GCM"`,
 * `epk` (the sender's ephemeral X25519 public JWK) and `ek` (the ML-KEM-1024 ciphertext,
 * base64url), plus whatever binding members the caller adds. With `lp(x)` = 4-byte big-endian
 * length of `x` followed by `x`, and every key in its raw encoding:
 *
 *   T    = lp(label) || lp(ek) || lp(epk.x) || lp(recipient ML-KEM pub) || lp(recipient X25519 x)
 *   salt = SHA-384(T)
 *   ikm  = ML-KEM shared secret (32 bytes) || X25519 shared secret (32 bytes)
 *   info = UTF8(label)
 *   key  = HKDF-SHA-384(ikm, salt, info, 256 bits)              -> AES-256-GCM key
 *   AES-256-GCM, 96-bit random iv, 128-bit tag, AAD = ASCII(BASE64URL(header))
 *
 * The salt binds both KEM ciphertexts, both recipient public keys and the label; the info (kept
 * short: WebCrypto caps it at 1024 bytes) repeats the label. The label names the protocol and
 * its version, so a ciphertext for one use or version never
 * opens under another. Needs WebCrypto ML-KEM: Node 24.7 or later, or Bun.
 */
import { base64url } from 'jose'

export const HYBRID_KEM_ALG = 'X25519+ML-KEM-1024'
export const HYBRID_KEM_ENC = 'A256GCM'

const ML_KEM = 'ML-KEM-1024'
const ML_KEM_PUBLIC_BYTES = 1_568
const ML_KEM_CIPHERTEXT_BYTES = 1_568
const X25519_BYTES = 32

/** The public half of a hybrid recipient, as it travels in JSON. */
export interface HybridRecipientPublicKey {
  readonly alg: typeof HYBRID_KEM_ALG
  readonly x25519: { readonly kty: 'OKP'; readonly crv: 'X25519'; readonly x: string }
  readonly mlkem: { readonly kty: 'AKP'; readonly alg: typeof ML_KEM; readonly pub: string }
  /** BASE64URL(SHA-256(`{"alg":...,"mlkem":<pub>,"x25519":<x>}`)), see {@link hybridRecipientKid}. */
  readonly kid: string
}

export interface HybridRecipientPrivateKey {
  readonly x25519: CryptoKey
  readonly mlkem: CryptoKey
}

interface KemSubtle {
  encapsulateBits(
    algorithm: { name: string },
    key: CryptoKey,
  ): Promise<{ sharedKey: ArrayBuffer; ciphertext: ArrayBuffer }>
  decapsulateBits(
    algorithm: { name: string },
    key: CryptoKey,
    ciphertext: BufferSource,
  ): Promise<ArrayBuffer>
}

const subtle = (): SubtleCrypto & KemSubtle => globalThis.crypto.subtle as SubtleCrypto & KemSubtle

let supported: Promise<boolean> | undefined

/** Whether this runtime's WebCrypto offers ML-KEM-1024 encapsulation. */
export function supportsHybridKem(): Promise<boolean> {
  supported ??= (async () => {
    try {
      const pair = (await subtle().generateKey({ name: ML_KEM }, false, [
        'encapsulateBits',
        'decapsulateBits',
      ] as unknown as KeyUsage[])) as CryptoKeyPair
      const { sharedKey, ciphertext } = await subtle().encapsulateBits(
        { name: ML_KEM },
        pair.publicKey,
      )
      const opened = await subtle().decapsulateBits({ name: ML_KEM }, pair.privateKey, ciphertext)
      return equalBytes(new Uint8Array(sharedKey), new Uint8Array(opened))
    } catch {
      return false
    }
  })()
  return supported
}

/** The recipient identifier: an RFC 7638-style SHA-256 thumbprint of its required members. */
export async function hybridRecipientKid(
  key: Pick<HybridRecipientPublicKey, 'x25519' | 'mlkem'>,
): Promise<string> {
  const canonical = JSON.stringify({
    alg: HYBRID_KEM_ALG,
    mlkem: key.mlkem.pub,
    x25519: key.x25519.x,
  })
  return base64url.encode(
    new Uint8Array(await subtle().digest('SHA-256', new TextEncoder().encode(canonical))),
  )
}

/** Generate a one-use hybrid recipient; the private keys are not extractable. */
export async function generateHybridRecipient(): Promise<{
  readonly publicKey: HybridRecipientPublicKey
  readonly privateKey: HybridRecipientPrivateKey
}> {
  const [x25519, mlkem] = await Promise.all([
    subtle().generateKey({ name: 'X25519' }, false, ['deriveBits']) as Promise<CryptoKeyPair>,
    subtle().generateKey({ name: ML_KEM }, false, [
      'encapsulateBits',
      'decapsulateBits',
    ] as unknown as KeyUsage[]) as Promise<CryptoKeyPair>,
  ])
  const x = base64url.encode(new Uint8Array(await subtle().exportKey('raw', x25519.publicKey)))
  const pub = base64url.encode(
    new Uint8Array(await subtle().exportKey('raw-public' as 'raw', mlkem.publicKey)),
  )
  const members = {
    x25519: { kty: 'OKP', crv: 'X25519', x },
    mlkem: { kty: 'AKP', alg: ML_KEM, pub },
  } as const
  const publicKey: HybridRecipientPublicKey = Object.freeze({
    alg: HYBRID_KEM_ALG,
    x25519: Object.freeze(members.x25519),
    mlkem: Object.freeze(members.mlkem),
    kid: await hybridRecipientKid(members),
  })
  return Object.freeze({
    publicKey,
    privateKey: Object.freeze({ x25519: x25519.privateKey, mlkem: mlkem.privateKey }),
  })
}

/** Admit a received hybrid recipient: exact members, exact sizes, matching kid. */
export async function acceptHybridRecipient(input: unknown): Promise<HybridRecipientPublicKey> {
  const value = input as Readonly<Record<string, unknown>> | null
  const x25519 = value?.x25519 as Readonly<Record<string, unknown>> | undefined
  const mlkem = value?.mlkem as Readonly<Record<string, unknown>> | undefined
  if (
    !exactKeys(value, ['alg', 'kid', 'mlkem', 'x25519']) ||
    value!.alg !== HYBRID_KEM_ALG ||
    typeof value!.kid !== 'string' ||
    !exactKeys(x25519, ['crv', 'kty', 'x']) ||
    x25519!.kty !== 'OKP' ||
    x25519!.crv !== 'X25519' ||
    decodedLength(x25519!.x) !== X25519_BYTES ||
    !exactKeys(mlkem, ['alg', 'kty', 'pub']) ||
    mlkem!.kty !== 'AKP' ||
    mlkem!.alg !== ML_KEM ||
    decodedLength(mlkem!.pub) !== ML_KEM_PUBLIC_BYTES
  ) {
    throw new TypeError('Hybrid recipient is invalid.')
  }
  const key = value as unknown as HybridRecipientPublicKey
  if ((await hybridRecipientKid(key)) !== key.kid) {
    throw new TypeError('Hybrid recipient kid is not its thumbprint.')
  }
  return key
}

/** Seal `plaintext` to one hybrid recipient. The header members are authenticated. */
export async function sealHybrid(
  recipient: HybridRecipientPublicKey,
  plaintext: Uint8Array<ArrayBuffer>,
  options: { readonly label: string; readonly header?: Readonly<Record<string, unknown>> },
): Promise<string> {
  const recipientX = decode(recipient.x25519.x)
  const recipientKem = decode(recipient.mlkem.pub)
  const [x25519Public, kemPublic] = await Promise.all([
    subtle().importKey('raw', recipientX, { name: 'X25519' }, false, []),
    subtle().importKey('raw-public' as 'raw', recipientKem, { name: ML_KEM }, false, [
      'encapsulateBits',
    ] as unknown as KeyUsage[]),
  ])
  const ephemeral = (await subtle().generateKey({ name: 'X25519' }, true, [
    'deriveBits',
  ])) as CryptoKeyPair
  const epk = new Uint8Array(await subtle().exportKey('raw', ephemeral.publicKey))
  const xShared = new Uint8Array(
    await subtle().deriveBits(
      { name: 'X25519', public: x25519Public } as EcdhKeyDeriveParams,
      ephemeral.privateKey,
      256,
    ),
  )
  const encapsulated = await subtle().encapsulateBits({ name: ML_KEM }, kemPublic)
  const ek = new Uint8Array(encapsulated.ciphertext)
  const cek = await deriveContentKey({
    label: options.label,
    kemShared: new Uint8Array(encapsulated.sharedKey),
    xShared,
    ek,
    epk,
    recipientKem,
    recipientX,
    usage: 'encrypt',
  })
  const header = {
    ...options.header,
    alg: HYBRID_KEM_ALG,
    enc: HYBRID_KEM_ENC,
    epk: { kty: 'OKP', crv: 'X25519', x: base64url.encode(epk) },
    ek: base64url.encode(ek),
  }
  const encodedHeader = base64url.encode(JSON.stringify(header))
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const sealed = new Uint8Array(
    await subtle().encrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: new TextEncoder().encode(encodedHeader),
        tagLength: 128,
      },
      cek,
      plaintext,
    ),
  )
  const ciphertext = sealed.subarray(0, sealed.length - 16)
  const tag = sealed.subarray(sealed.length - 16)
  return [
    encodedHeader,
    '',
    base64url.encode(iv),
    base64url.encode(ciphertext),
    base64url.encode(tag),
  ].join('.')
}

/** Open a hybrid compact JWE. Any malformed or forged input fails with one opaque error. */
export async function openHybrid(
  compact: string,
  recipient: {
    readonly publicKey: HybridRecipientPublicKey
    readonly privateKey: HybridRecipientPrivateKey
  },
  options: { readonly label: string },
): Promise<{ readonly plaintext: Uint8Array; readonly protectedHeader: Record<string, unknown> }> {
  try {
    const parts = compact.split('.')
    if (parts.length !== 5 || parts[1] !== '') throw new TypeError('shape')
    const [encodedHeader, , encodedIv, encodedCiphertext, encodedTag] = parts as [
      string,
      string,
      string,
      string,
      string,
    ]
    const header = JSON.parse(new TextDecoder().decode(decode(encodedHeader))) as Record<
      string,
      unknown
    >
    const epkJwk = header.epk as Readonly<Record<string, unknown>> | undefined
    if (
      header === null ||
      typeof header !== 'object' ||
      header.alg !== HYBRID_KEM_ALG ||
      header.enc !== HYBRID_KEM_ENC ||
      typeof header.ek !== 'string' ||
      !exactKeys(epkJwk, ['crv', 'kty', 'x']) ||
      epkJwk!.kty !== 'OKP' ||
      epkJwk!.crv !== 'X25519' ||
      typeof epkJwk!.x !== 'string'
    ) {
      throw new TypeError('header')
    }
    const ek = decode(header.ek)
    const epk = decode(epkJwk!.x as string)
    const iv = decode(encodedIv)
    const tag = decode(encodedTag)
    if (
      ek.length !== ML_KEM_CIPHERTEXT_BYTES ||
      epk.length !== X25519_BYTES ||
      iv.length !== 12 ||
      tag.length !== 16
    ) {
      throw new TypeError('sizes')
    }
    const ephemeral = await subtle().importKey('raw', epk, { name: 'X25519' }, false, [])
    const xShared = new Uint8Array(
      await subtle().deriveBits(
        { name: 'X25519', public: ephemeral } as EcdhKeyDeriveParams,
        recipient.privateKey.x25519,
        256,
      ),
    )
    const kemShared = new Uint8Array(
      await subtle().decapsulateBits({ name: ML_KEM }, recipient.privateKey.mlkem, ek),
    )
    const cek = await deriveContentKey({
      label: options.label,
      kemShared,
      xShared,
      ek,
      epk,
      recipientKem: decode(recipient.publicKey.mlkem.pub),
      recipientX: decode(recipient.publicKey.x25519.x),
      usage: 'decrypt',
    })
    const ciphertext = decode(encodedCiphertext)
    const sealed = new Uint8Array(ciphertext.length + tag.length)
    sealed.set(ciphertext)
    sealed.set(tag, ciphertext.length)
    const plaintext = new Uint8Array(
      await subtle().decrypt(
        {
          name: 'AES-GCM',
          iv,
          additionalData: new TextEncoder().encode(encodedHeader),
          tagLength: 128,
        },
        cek,
        sealed,
      ),
    )
    return { plaintext, protectedHeader: header }
  } catch {
    throw new TypeError('Could not open the hybrid ciphertext.')
  }
}

async function deriveContentKey(input: {
  readonly label: string
  readonly kemShared: Uint8Array
  readonly xShared: Uint8Array
  readonly ek: Uint8Array
  readonly epk: Uint8Array
  readonly recipientKem: Uint8Array
  readonly recipientX: Uint8Array
  readonly usage: 'encrypt' | 'decrypt'
}): Promise<CryptoKey> {
  const transcript = concat(
    lengthPrefixed(new TextEncoder().encode(input.label)),
    lengthPrefixed(input.ek),
    lengthPrefixed(input.epk),
    lengthPrefixed(input.recipientKem),
    lengthPrefixed(input.recipientX),
  )
  const salt = new Uint8Array(await subtle().digest('SHA-384', transcript))
  const ikm = await subtle().importKey(
    'raw',
    concat(input.kemShared, input.xShared),
    'HKDF',
    false,
    ['deriveKey'],
  )
  return subtle().deriveKey(
    { name: 'HKDF', hash: 'SHA-384', salt, info: new TextEncoder().encode(input.label) },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    [input.usage],
  )
}

/** Decode base64url into bytes backed by a plain ArrayBuffer, as WebCrypto requires. */
function decode(value: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(base64url.decode(value))
}

function lengthPrefixed(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + bytes.length)
  new DataView(out.buffer).setUint32(0, bytes.length)
  out.set(bytes, 4)
  return out
}

function concat(...parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index])
}

function decodedLength(value: unknown): number {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/u.test(value)) return -1
  try {
    return decode(value).length
  } catch {
    return -1
  }
}

function exactKeys(value: unknown, keys: readonly string[]): boolean {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const actual = Object.keys(value).sort()
  return actual.length === keys.length && actual.every((key, index) => key === keys[index])
}
