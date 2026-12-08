import { AstraleError } from '../errors'

/**
 * Resolve the JOSE algorithm to use with this key. Prefers `privateJwk.alg`
 * when present, otherwise derives it from the JWK’s `crv`/`kty` pair.
 * Portable V1 identity exports permit JWKs without `alg`.
 */
export function inferAlg(privateJwk: Record<string, unknown>, keyPath?: string): string {
  const explicit = privateJwk.alg
  if (typeof explicit === 'string' && explicit.length > 0) {
    if (explicit === 'ML-DSA-87' || explicit === 'ES256' || explicit === 'EdDSA') return explicit
    throw unsupportedAlgorithm(explicit, keyPath)
  }
  const crv = privateJwk.crv
  const kty = privateJwk.kty
  if (kty === 'AKP') {
    const where = keyPath ? ` at ${keyPath}` : ''
    throw new AstraleError(
      'INVALID_KEY_FILE',
      `AKP JWK${where} must name its algorithm in \`alg\`.`,
      'Re-stamp the file with `"alg": "ML-DSA-87"`, or regenerate via `astrale identity create`.',
    )
  }
  if (kty === 'EC' && crv === 'P-256') return 'ES256'
  if (kty === 'OKP' && crv === 'Ed25519') return 'EdDSA'
  const where = keyPath ? ` at ${keyPath}` : ''
  throw new AstraleError(
    'INVALID_KEY_FILE',
    `JWK${where} is missing both \`alg\` and a recognizable \`(kty, crv)\` pair — cannot pick a signing algorithm.`,
    'Re-stamp the file with `"alg": "ES256"` (P-256 EC keys) or `"alg": "EdDSA"` (Ed25519 OKP keys), or regenerate via `astrale identity create`.',
  )
}

function unsupportedAlgorithm(algorithm: string, keyPath?: string): AstraleError {
  const where = keyPath ? ` at ${keyPath}` : ''
  return new AstraleError(
    'INVALID_KEY_FILE',
    `JWK${where} selects unsupported signing algorithm ${JSON.stringify(algorithm)}.`,
    'Use an ML-DSA-87 key (CNSA 2.0, the default of `astrale identity create`), an ES256 P-256 key or an EdDSA Ed25519 key.',
  )
}
