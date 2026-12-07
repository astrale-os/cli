/**
 * A file as the Studio says it: its size in a few characters, its media type as the short name a
 * reader knows (`PNG`, `JSON`, `PDF`). The exact media type and digest are read on intent, never
 * in the line.
 */
import type { FileFacts, FileRef } from '@shared/schema/file-value'

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

/** `512 B`, `12 KB`, `1.5 MB`: binary units, one decimal under ten. */
export function sizeWords(bytes: number): string {
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit++
  }
  const shown = unit === 0 || value >= 10 ? Math.round(value) : Math.round(value * 10) / 10
  return `${shown} ${UNITS[unit]}`
}

/** Media types whose short name is not their subtype. */
const NAMED: Readonly<Record<string, string>> = {
  'application/octet-stream': 'Binary',
  'text/plain': 'Text',
  'text/markdown': 'Markdown',
  'text/javascript': 'JavaScript',
  'application/javascript': 'JavaScript',
  'application/gzip': 'GZIP',
  'application/msword': 'Word',
  'application/vnd.ms-excel': 'Excel',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'Excel',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'PowerPoint',
}

const essenceOf = (mediaType: string) => mediaType.split(';')[0]!.trim().toLowerCase()

/**
 * A media type as a reader names it: `PNG`, `JSON`, `PDF`, `Text`. Past the known ones, its subtype
 * without a vendor or experimental prefix nor a structured suffix (`image/svg+xml` → `SVG`).
 */
export function mediaTypeWords(mediaType: string): string {
  const essence = essenceOf(mediaType)
  const named = NAMED[essence]
  if (named !== undefined) return named
  const subtype = essence.split('/')[1] ?? essence
  const bare = subtype.replace(/^(?:vnd\.|x-)/u, '').split('+')[0]!
  const last = bare.slice(bare.lastIndexOf('.') + 1) || subtype
  return last.length <= 5 ? last.toUpperCase() : last
}

/** Media types whose file extension is not their subtype. */
const EXTENSIONS: Readonly<Record<string, string>> = {
  'application/octet-stream': 'bin',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/javascript': 'js',
  'application/javascript': 'js',
  'application/gzip': 'gz',
  'image/jpeg': 'jpg',
  'application/msword': 'doc',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
}

/**
 * The name a file is saved under: `name` with the extension of its media type (`report.pdf`), or
 * `name` alone where its media type names none.
 */
export function fileNameOf(name: string, mediaType: string): string {
  const essence = essenceOf(mediaType)
  const subtype = (essence.split('/')[1] ?? '').replace(/^(?:vnd\.|x-)/u, '').split('+')[0]!
  const extension = EXTENSIONS[essence] ?? (/^[a-z0-9]{1,5}$/u.test(subtype) ? subtype : '')
  return extension === '' ? name : `${name}.${extension}`
}

/** A file held, in a line: `PNG · 12 KB`. */
export const fileWords = (file: FileRef): string =>
  `${mediaTypeWords(file.mediaType)} · ${sizeWords(file.size)}`

/**
 * What a file type accepts, each in a few words: `Up to 10 MB`, then its media types by their short
 * names; nothing when it accepts any file.
 */
export function acceptedWords(facts: FileFacts): { size?: string; types?: string[] } {
  return {
    ...(facts.maxBytes === undefined ? {} : { size: `Up to ${sizeWords(facts.maxBytes)}` }),
    ...(facts.mediaTypes === undefined ? {} : { types: facts.mediaTypes.map(mediaTypeWords) }),
  }
}
