/**
 * `@astrale-os/studio/extraction`: the digest of what reads a Domain into a Schema bundle, and the
 * sources a build of the CLI carries to compute it without Studio's sources on disk.
 */
export {
  carryExtractionSources,
  extractionDigest,
  extractionSourcesModule,
} from '../server/introspect/extraction-digest'
