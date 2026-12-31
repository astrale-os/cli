export {
  acceptKeypair,
  fileExists,
  importKeypair,
  keypairPaths,
  persistKeypair,
  readKeypair,
  removeKeypair,
} from './pair'
export { signAs, signIdentityCredential } from './credential'
export {
  CLASSICAL_SIGNING_ALGORITHM,
  DEFAULT_SIGNING_ALGORITHM,
  SIGNING_ALGORITHMS,
  inferAlg,
  isPostQuantumAlgorithm,
  platformAdmitsPostQuantumKeys,
  resolveSigningAlgorithm,
  type ResolvedSigningAlgorithm,
  type SigningAlgorithm,
} from './algorithm'
