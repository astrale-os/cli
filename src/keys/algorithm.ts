import { AstraleError } from '../errors'

/** Every JOSE signing algorithm a local identity key may use: these are read, and signed with. */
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
 * The one algorithm new keys get unless another is asked for. It never depends on what this runtime
 * or the Astrale SDK can do: a Kernel that does not know a newer algorithm refuses its identities.
 */
export const DEFAULT_SIGNING_ALGORITHM: SigningAlgorithm = 'ES384'

const EC_CURVES: Readonly<Record<string, SigningAlgorithm>> = {
  'P-256': 'ES256',
  'P-384': 'ES384',
  'P-521': 'ES512',
}

function isSigningAlgorithm(value: unknown): value is SigningAlgorithm {
  return typeof value === 'string' && (SIGNING_ALGORITHMS as readonly string[]).includes(value)
}

/** Admit the algorithm asked for a new key, or the default when none is. */
export function acceptSigningAlgorithm(
  requested: string = DEFAULT_SIGNING_ALGORITHM,
): SigningAlgorithm {
  if (isSigningAlgorithm(requested)) return requested
  throw new AstraleError(
    'INVALID_FLAG',
    `Unsupported key algorithm ${JSON.stringify(requested)}.`,
    `Use one of: ${SIGNING_ALGORITHMS.join(', ')}.`,
  )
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
