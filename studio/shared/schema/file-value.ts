/**
 * A file as a Domain's Schema declares it, recognised by the mark the SDK's value builders write
 * on the schema they emit (`x-astrale-value-kind`), never by the names of its fields:
 *
 * - `schema.values.blob({ maxBytes, mediaTypes })`, a Node Property holding a file. It holds the
 *   Kernel's artifact Ref (`FileRef`); its size bound and media types are the Ref's own bounds.
 * - `schema.values.file({ maxBytes, mediaTypes })`, a field of a callable's input taking a file. It
 *   takes an upload receipt; what it accepts is under `x-astrale-file`.
 *
 * Structural reads of the serialized schema only: the SDK's admission stays the authority over
 * whether a schema is a canonical one.
 */

/** The SDK's mark on a value schema it built, naming the kind of value. */
export const VALUE_KIND_KEYWORD = 'x-astrale-value-kind'
/** Where a file field states what it accepts. */
const FILE_KEYWORD = 'x-astrale-file'

/** What a file value accepts: the size it may reach and its media types, when it states them. */
export interface FileFacts {
  /** the largest file accepted, in bytes */
  readonly maxBytes?: number
  /** the media types accepted; none: any */
  readonly mediaTypes?: readonly string[]
}

/** What a blob Property holds and a read shows: the Kernel's artifact Ref, never the bytes. */
export interface FileRef {
  readonly digest: string
  readonly mediaType: string
  readonly size: number
}

type JsonRecord = Readonly<Record<string, unknown>>

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const strings = (value: unknown): string[] | undefined =>
  Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string')
    ? value
    : undefined

const bound = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined

function facts(maxBytes: unknown, mediaTypes: unknown): FileFacts {
  const max = bound(maxBytes)
  const types = strings(mediaTypes)
  return {
    ...(max === undefined ? {} : { maxBytes: max }),
    ...(types === undefined ? {} : { mediaTypes: types }),
  }
}

/**
 * What the file `schema` declares accepts, or `undefined` when it declares no file: a blob
 * Property (`schema.values.blob`) or a file field (`schema.values.file`).
 */
export function fileFactsOf(schema: unknown): FileFacts | undefined {
  if (!isRecord(schema)) return undefined
  const kind = schema[VALUE_KIND_KEYWORD]
  if (kind === 'blob') {
    const fields = isRecord(schema.properties) ? schema.properties : {}
    const size = isRecord(fields.size) ? fields.size : {}
    const mediaType = isRecord(fields.mediaType) ? fields.mediaType : {}
    return facts(size.maximum, mediaType.enum)
  }
  if (kind === 'file') {
    const stated = isRecord(schema[FILE_KEYWORD]) ? schema[FILE_KEYWORD] : {}
    return facts(stated.maxBytes, stated.mediaTypes)
  }
  return undefined
}

/** Whether `schema` declares a file. */
export const isFileSchema = (schema: unknown): boolean => fileFactsOf(schema) !== undefined

/**
 * The file a value holds, read where its schema declares a file: the Ref a blob Property holds.
 * `undefined` for anything else, as a dataset's value its Schema would refuse.
 */
export function fileRefOf(value: unknown): FileRef | undefined {
  if (!isRecord(value)) return undefined
  const { digest, mediaType, size } = value
  return typeof digest === 'string' &&
    typeof mediaType === 'string' &&
    typeof size === 'number' &&
    Number.isSafeInteger(size) &&
    size >= 0
    ? { digest, mediaType, size }
    : undefined
}
