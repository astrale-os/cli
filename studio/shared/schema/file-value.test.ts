import { schema } from '@astrale-os/sdk/schema'
import { describe, expect, test } from 'bun:test'

import { fileFactsOf, fileRefOf, isFileSchema } from './file-value'

/** The schemas the SDK writes, as a Domain's serialized Schema carries them. */
const serialized = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

describe('a file in a Schema', () => {
  test('a blob Property is a file, with its size bound and media types', () => {
    const blob = serialized(
      schema.values.blob({ maxBytes: 2048, mediaTypes: ['image/png', 'application/json'] }),
    )
    expect(fileFactsOf(blob)).toEqual({
      maxBytes: 2048,
      mediaTypes: ['application/json', 'image/png'],
    })
  })

  test('a blob Property accepting any media type states its size bound alone', () => {
    expect(fileFactsOf(serialized(schema.values.blob({ maxBytes: 10 })))).toEqual({
      maxBytes: 10,
    })
  })

  test('a file field states what it accepts, or nothing', () => {
    expect(
      fileFactsOf(serialized(schema.values.file({ maxBytes: 5, mediaTypes: ['text/csv'] }))),
    ).toEqual({ maxBytes: 5, mediaTypes: ['text/csv'] })
    expect(fileFactsOf(serialized(schema.values.file()))).toEqual({})
  })

  test('an object with the same fields is no file: the mark says it, not the names', () => {
    const lookalike = {
      type: 'object',
      properties: {
        digest: { type: 'string' },
        mediaType: { type: 'string' },
        size: { type: 'integer', maximum: 10 },
      },
    }
    expect(isFileSchema(lookalike)).toBe(false)
    expect(isFileSchema({ type: 'string' })).toBe(false)
    expect(isFileSchema(serialized(schema.values.instant))).toBe(false)
    expect(isFileSchema(undefined)).toBe(false)
  })
})

describe('the file a value holds', () => {
  test('a blob Property holds the Kernel’s Ref', () => {
    const ref = { digest: `sha256:${'a'.repeat(64)}`, mediaType: 'application/json', size: 12 }
    expect(fileRefOf(ref)).toEqual(ref)
  })

  test('anything else holds none', () => {
    expect(fileRefOf('receipt')).toBeUndefined()
    expect(fileRefOf({ digest: 'sha256:x', mediaType: 'text/plain', size: -1 })).toBeUndefined()
    expect(fileRefOf(null)).toBeUndefined()
  })
})
