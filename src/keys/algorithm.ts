import { jwk } from '@astrale-os/sdk/auth'

import { AstraleError } from '../errors'

/** Every JOSE signing algorithm a local identity key may use. */
export const SIGNING_ALGORITHMS = [
  'ML-DSA-87',
  'ML-DSA-65',
  'ML-DSA-44',
  'ES512',
  'ES384',
  'ES256',
  'EdDSA',
] as const

export type SigningAlgorithm = (typeof SIGNING_ALGORITHMS)[number]

/**
 * New identities sign with ML-DSA-87 (FIPS 204, CNSA 2.0) when both this runtime and the Astrale
 * platform release this CLI is built against admit it.
 */
export const DEFAULT_SIGNING_ALGORITHM: SigningAlgorithm = 'ML-DSA-87'

/** The strongest classical algorithm (CNSA 1.0), used when ML-DSA is unavailable here. */
export const CLASSICAL_SIGNING_ALGORITHM: SigningAlgorithm = 'ES384'

const POST_QUANTUM = new Set<string>(['ML-DSA-44', 'ML-DSA-65', 'ML-DSA-87'])
const EC_CURVES: Readonly<Record<string, SigningAlgorithm>> = {
  'P-256': 'ES256',
  'P-384': 'ES384',
  'P-521': 'ES512',
}

export function isSigningAlgorithm(value: unknown): value is SigningAlgorithm {
  return typeof value === 'string' && (SIGNING_ALGORITHMS as readonly string[]).includes(value)
}

export function isPostQuantumAlgorithm(algorithm: string): boolean {
  return POST_QUANTUM.has(algorithm)
}

/**
 * Resolve the JOSE algorithm to use with this key. Prefers `privateJwk.alg`
 * when present, otherwise derives it from the JWK's `crv`/`kty` pair.
 * Portable V1 identity exports permit JWKs without `alg`. ML-DSA (`kty: "AKP"`)
 * keys always name their algorithm, as RFC 9964 requires.
 */
export function inferAlg(privateJwk: Record<string, unknown>, keyPath?: string): SigningAlgorithm {
  const explicit = privateJwk.alg
  if (typeof explicit === 'string' && explicit.length > 0) {
    if (isSigningAlgorithm(explicit)) return explicit
    throw unsupportedAlgorithm(explicit, keyPath)
  }
  const crv = privateJwk.crv
  const kty = privateJwk.kty
  if (kty === 'EC' && typeof crv === 'string' && Object.hasOwn(EC_CURVES, crv)) {
    return EC_CURVES[crv]!
  }
  if (kty === 'OKP' && crv === 'Ed25519') return 'EdDSA'
  const where = keyPath ? ` at ${keyPath}` : ''
  throw new AstraleError(
    'INVALID_KEY_FILE',
    `JWK${where} is missing both \`alg\` and a recognizable \`(kty, crv)\` pair - cannot pick a signing algorithm.`,
    'Re-stamp the file with its `"alg"` (for example `"ES384"` for P-384 EC keys, `"EdDSA"` for Ed25519 OKP keys, `"ML-DSA-87"` for AKP keys), or regenerate via `astrale identity create`.',
  )
}

function unsupportedAlgorithm(algorithm: string, keyPath?: string): AstraleError {
  const where = keyPath ? ` at ${keyPath}` : ''
  return new AstraleError(
    'INVALID_KEY_FILE',
    `JWK${where} selects unsupported signing algorithm ${JSON.stringify(algorithm)}.`,
    `Use one of: ${SIGNING_ALGORITHMS.join(', ')}.`,
  )
}

const support = new Map<string, Promise<boolean>>()

/** Whether this runtime's WebCrypto can generate and use keys of this algorithm. */
export function supportsSigningAlgorithm(algorithm: SigningAlgorithm): Promise<boolean> {
  if (!isPostQuantumAlgorithm(algorithm)) return Promise.resolve(true)
  let known = support.get(algorithm)
  if (known === undefined) {
    known = globalThis.crypto.subtle
      .generateKey({ name: algorithm }, false, ['sign', 'verify'])
      .then(
        () => true,
        () => false,
      )
    support.set(algorithm, known)
  }
  return known
}

/**
 * Whether the Astrale SDK this CLI is built against admits ML-DSA public keys. Its JWK admission
 * is the Kernel's own: until it admits `kty: "AKP"`, a Kernel of the same release cannot
 * register or verify an ML-DSA identity.
 */
export function platformAdmitsPostQuantumKeys(): boolean {
  try {
    jwk.acceptPublic({ kty: 'AKP', alg: DEFAULT_SIGNING_ALGORITHM, pub: 'AAAA' })
    return true
  } catch {
    return false
  }
}

export interface ResolvedSigningAlgorithm {
  readonly algorithm: SigningAlgorithm
  /** Set when the default could not be used and the classical algorithm replaced it. */
  readonly fallbackFrom?: SigningAlgorithm
  /** `runtime`: Node before 24.7. `platform`: the Astrale SDK does not admit ML-DSA yet. */
  readonly fallbackReason?: 'runtime' | 'platform'
}

/**
 * Pick the algorithm of a new key: the requested one, else ML-DSA-87, else ES384 when this
 * runtime (Node before 24.7) or the Astrale platform release cannot use ML-DSA yet. An explicit
 * request the runtime cannot honor fails.
 */
export async function resolveSigningAlgorithm(
  requested?: string,
  admitsPostQuantum: () => boolean = platformAdmitsPostQuantumKeys,
): Promise<ResolvedSigningAlgorithm> {
  if (requested !== undefined) {
    if (!isSigningAlgorithm(requested)) {
      throw new AstraleError(
        'INVALID_FLAG',
        `Unsupported key algorithm ${JSON.stringify(requested)}.`,
        `Use one of: ${SIGNING_ALGORITHMS.join(', ')}.`,
      )
    }
    if (!(await supportsSigningAlgorithm(requested))) {
      throw new AstraleError(
        'UNSUPPORTED_KEY_ALGORITHM',
        `This runtime (Node ${process.versions.node}) cannot generate ${requested} keys.`,
        `Use Node 24.7 or later, or choose --algorithm ${CLASSICAL_SIGNING_ALGORITHM}.`,
      )
    }
    return { algorithm: requested }
  }
  if (!(await supportsSigningAlgorithm(DEFAULT_SIGNING_ALGORITHM))) {
    return classicalFallback('runtime')
  }
  if (!admitsPostQuantum()) return classicalFallback('platform')
  return { algorithm: DEFAULT_SIGNING_ALGORITHM }
}

function classicalFallback(reason: 'runtime' | 'platform'): ResolvedSigningAlgorithm {
  return {
    algorithm: CLASSICAL_SIGNING_ALGORITHM,
    fallbackFrom: DEFAULT_SIGNING_ALGORITHM,
    fallbackReason: reason,
  }
}
