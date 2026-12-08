# CLI key material

This Node-only module owns local identity key material. Every identity uses its own
`<subject>.private.jwk` / `<subject>.public.jwk` pair, including an identity named `manager`. Writes are private and
atomic through State. Signing admits the selected private JWK algorithm and never substitutes
manager material for a missing identity key.

Externally supplied or persisted pairs cross a proof-loss boundary here. Keys accepts only supported
algorithms, keeps paths inside the selected key directory, rejects private material in the public
file, and proves private/public correspondence before returning or replacing files.

Only import/export and scaffold code use the raw-key operations. Ordinary connection code receives
signed credentials or public material.

New keys default to ML-DSA-87 (`kty: "AKP"`). Where the runtime cannot generate ML-DSA (Node
before 24.7) or the Astrale SDK release does not admit ML-DSA public keys yet, new keys use ES384.
Existing ES256, ES384, ES512 and EdDSA keys keep signing with their own algorithm, which always
comes from the key, never from a caller.

`hybrid-kem.ts` owns hybrid X25519 + ML-KEM-1024 public-key encryption (HKDF-SHA-384,
AES-256-GCM), used by the version 2 Instance root identity transfer.
