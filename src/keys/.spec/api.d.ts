import type { JWK } from 'jose'

export type KeypairPaths = {
  readonly privatePath: string
  readonly publicPath: string
}

export interface Keypair {
  readonly privateJwk: JWK
  readonly publicJwk: JWK
  readonly kid?: string
}

export interface KeypairInput {
  readonly privateJwk: unknown
  readonly publicJwk: unknown
}

export function keypairPaths(subject: string, keysDir?: string): KeypairPaths

export function fileExists(path: string): Promise<boolean>

export type SigningAlgorithm =
  | 'ML-DSA-87'
  | 'ML-DSA-65'
  | 'ML-DSA-44'
  | 'ES512'
  | 'ES384'
  | 'ES256'
  | 'EdDSA'

/** New keys default to ML-DSA-87, or ES384 where the runtime cannot do ML-DSA. */
export function persistKeypair(
  subject: string,
  opts?: {
    readonly keysDir?: string
    readonly kid?: string
    readonly algorithm?: SigningAlgorithm
  },
): Promise<{
  readonly publicJwk: JWK
  readonly privateJwk: JWK
  readonly kid: string
  readonly algorithm: SigningAlgorithm
}>

/** Admit supported private/public JWKs and prove that they form one pair. */
export function acceptKeypair(input: KeypairInput): Promise<Keypair>

/** Decode and cryptographically prove a persisted subject keypair. */
export function readKeypair(subject: string, keysDir?: string): Promise<Keypair>

/** Admit and atomically persist one externally supplied subject keypair. */
export function importKeypair(
  subject: string,
  input: KeypairInput,
  keysDir?: string,
): Promise<Keypair>

export function removeKeypair(subject: string, keysDir?: string): Promise<void>

/** Sign as an identity whose key need not be stored here. */
export function signIdentityCredential(options: {
  readonly privateJwk: JWK
  readonly kid: string
  readonly issuer: string
  readonly subject: string
  readonly audience: string
}): Promise<string>

export function signAs(
  subject: string,
  keysDir: string | undefined,
  opts: {
    readonly issuer: string
    readonly audience?: string
    readonly subject?: string
  },
): Promise<string>
