/** Pure structural helpers for JSON trust boundaries. */

export type JsonRecord = Record<string, unknown>
export type JsonDecoder<T> = (value: unknown) => T | undefined

/** Whether `value` is a JSON object: neither `null` nor an array. */
export function isJsonRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function asJsonRecord(value: unknown): JsonRecord | undefined {
  return isJsonRecord(value) ? value : undefined
}

export function asJsonArray(value: unknown): unknown[] | undefined {
  return Array.isArray(value) ? value : undefined
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export function asBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

export function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function asStringArray(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : undefined
}

/** Decode every element of an array, dropping the ones `decode` rejects. */
export function decodeEach<T>(value: unknown, decode: JsonDecoder<T>): T[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.flatMap((item) => {
    const decoded = decode(item)
    return decoded === undefined ? [] : [decoded]
  })
}

export function asStringRecord(value: unknown): Record<string, string> | undefined {
  const record = asJsonRecord(value)
  if (!record || Object.values(record).some((item) => typeof item !== 'string')) return undefined
  return record as Record<string, string>
}

/** Parse JSON as untrusted data. `undefined` means syntax failure. */
export function parseJson(text: string): unknown | undefined {
  try {
    const value: unknown = JSON.parse(text)
    return value
  } catch {
    return undefined
  }
}

/** A value decoded whole, or why it was refused. */
export type Decoded<T> = { readonly value: T } | { readonly problem: string }

/** A decoder that says why a value does not decode whole. */
export type StrictDecoder<T> = (value: unknown) => Decoded<T>

/** The refusal of a strict decoder. */
export const refused = (problem: string): { readonly problem: string } => ({ problem })
