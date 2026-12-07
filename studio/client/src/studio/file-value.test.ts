import type { JsonSchema } from '@shared/contracts/schema'

import { schema } from '@astrale-os/sdk/schema'
import { expect, test } from 'bun:test'
import { File, FileArchive, FileBraces, FileImage, FileSpreadsheet, FileText } from 'lucide-react'

import { fieldChildren, friendlyType } from '@/lib/value-type'

import { propertyLines } from './data/model'
import { fileGlyphOf } from './file-value'
import { typeWords, valueKindOf, valueTypeOf } from './inspector/structure'
import { bundle, classRef, nodeClass } from './schema/__tests__/fixture'
import { valueSchema } from './schema/property-order'

/** A schema the SDK writes, as a Domain's serialized Schema carries it. */
const serialized = (value: unknown) => JSON.parse(JSON.stringify(value)) as JsonSchema

const receipt = serialized(schema.values.blob({ maxBytes: 1024, mediaTypes: ['application/pdf'] }))
const upload = serialized(schema.values.file({ maxBytes: 2048 }))

test('a file reads as one: `File`, never an object of its Ref’s fields', () => {
  for (const file of [receipt, upload]) {
    expect(typeWords(file)).toBe('File')
    expect(valueKindOf(file)).toBe('file')
    expect(friendlyType(file)).toMatchObject({ label: 'File', icon: File })
    expect(fieldChildren(file)).toEqual([])
  }
  // what it accepts rides along, read on intent, never in its words
  expect(valueTypeOf(bundle({}), receipt)).toEqual({
    type: 'File',
    kind: 'file',
    file: { maxBytes: 1024, mediaTypes: ['application/pdf'] },
  })
  // an input holding a file opens to its fields, and the file stays one row
  const input: JsonSchema = {
    type: 'object',
    properties: { name: { type: 'string' }, attachment: serialized(schema.values.file()) },
  }
  expect(fieldChildren(input).map((field) => typeWords(field.schema))).toEqual(['Text', 'File'])
})

test('a Node’s file reads as its kind and size, the Ref kept for the row that shows it', () => {
  const fixture = bundle({
    Invoice: nodeClass('Invoice', { properties: { receipt, note: { type: 'string' } } }),
  })
  const ref = { digest: `sha256:${'a'.repeat(64)}`, mediaType: 'application/pdf', size: 3072 }
  const schemaOf = valueSchema(fixture, classRef('local.example.dev', 'Invoice'))
  const lines = propertyLines(
    { receipt: ref, note: { digest: 'sha256:b', mediaType: 'text/plain', size: 1 } },
    { schema: schemaOf },
  )
  expect(lines.filter((line) => line.depth === 0)).toEqual([
    { key: 'receipt', label: 'receipt', value: 'PDF · 3 KB', depth: 0, file: ref },
    // a value shaped as a file, in a Property that holds none, stays as written
    expect.objectContaining({ key: 'note', depth: 0 }),
  ])
  expect(lines.find((line) => line.key === 'note')?.file).toBeUndefined()
})

test('a file wears the glyph of what it holds', () => {
  expect(fileGlyphOf('image/png')).toBe(FileImage)
  expect(fileGlyphOf('application/ld+json')).toBe(FileBraces)
  expect(fileGlyphOf('text/csv; charset=utf-8')).toBe(FileSpreadsheet)
  expect(fileGlyphOf('application/x-tar')).toBe(FileArchive)
  expect(fileGlyphOf('application/pdf')).toBe(FileText)
  expect(fileGlyphOf('application/octet-stream')).toBe(File)
})
