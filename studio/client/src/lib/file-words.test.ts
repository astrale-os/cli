import { expect, test } from 'bun:test'

import { acceptedWords, fileNameOf, fileWords, mediaTypeWords, sizeWords } from './file-words'

test('a size reads in binary units, one decimal under ten', () => {
  expect(sizeWords(0)).toBe('0 B')
  expect(sizeWords(512)).toBe('512 B')
  expect(sizeWords(1536)).toBe('1.5 KB')
  expect(sizeWords(12 * 1024)).toBe('12 KB')
  expect(sizeWords(10 * 1024 * 1024)).toBe('10 MB')
  expect(sizeWords(100 * 1024 * 1024)).toBe('100 MB')
})

test('a media type reads as the short name a reader knows', () => {
  expect(mediaTypeWords('image/png')).toBe('PNG')
  expect(mediaTypeWords('application/json')).toBe('JSON')
  expect(mediaTypeWords('application/pdf')).toBe('PDF')
  expect(mediaTypeWords('image/svg+xml')).toBe('SVG')
  expect(mediaTypeWords('text/plain;charset=utf-8')).toBe('Text')
  expect(mediaTypeWords('application/octet-stream')).toBe('Binary')
  expect(mediaTypeWords('application/vnd.apple.keynote')).toBe('keynote')
  expect(mediaTypeWords('application/x-tar')).toBe('TAR')
})

test('a file held reads as its kind and size; what a type accepts, as a bound and kinds', () => {
  expect(fileWords({ digest: 'sha256:x', mediaType: 'application/json', size: 2048 })).toBe(
    'JSON · 2 KB',
  )
  expect(acceptedWords({ maxBytes: 1024 * 1024, mediaTypes: ['image/png', 'image/jpeg'] })).toEqual(
    { size: 'Up to 1 MB', types: ['PNG', 'JPEG'] },
  )
  expect(acceptedWords({})).toEqual({})
})

test('a file is saved under its name and the extension its media type names', () => {
  expect(fileNameOf('receipt', 'application/pdf')).toBe('receipt.pdf')
  expect(fileNameOf('notes', 'text/plain; charset=utf-8')).toBe('notes.txt')
  expect(fileNameOf('photo', 'image/jpeg')).toBe('photo.jpg')
  expect(fileNameOf('drawing', 'image/svg+xml')).toBe('drawing.svg')
  expect(fileNameOf('deck', 'application/vnd.apple.keynote')).toBe('deck')
})
