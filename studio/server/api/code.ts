/**
 * A Domain's code, read-only, one file at a time: what the inspector's code view shows. Only a
 * code file inside the Domain's own folder is served, by its Domain-relative path; a path that
 * leaves the folder, by `..`, by an absolute path or through a link, is refused. Live reads an
 * installed Schema, which carries no source, so it serves nothing.
 */
import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, relative } from 'node:path'

import type { DomainRouteContext } from './http'

import { LIVE_PARAM } from '../../shared/contracts/source'
import { badRequest, json, notFound } from './http'

/** The longest file served: a handler, a mutation, never a bundle. */
export const CODE_LIMIT = 1024 * 1024

const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/

/** Why `path` cannot name a code file of the Domain, or nothing when it can. */
export function codePathProblem(path: string): string | undefined {
  if (path === '' || path.includes('\0') || path.includes('\\')) return 'not a path'
  if (isAbsolute(path)) return 'not relative to the Domain'
  const segments = path.split('/')
  if (segments.some((each) => each === '' || each.startsWith('.') || each === 'node_modules'))
    return 'not a path inside the Domain'
  if (!CODE_FILE.test(path)) return 'not a code file'
  return undefined
}

/** The text of the code file at `path` in the Domain at `root`, or why it is not served. */
export async function codeFile(
  root: string,
  path: string,
): Promise<{ text: string } | { refused: 'bad' | 'missing'; why: string }> {
  const problem = codePathProblem(path)
  if (problem !== undefined) return { refused: 'bad', why: problem }
  let base: string
  let file: string
  try {
    base = await realpath(root)
    file = await realpath(join(base, path))
  } catch {
    return { refused: 'missing', why: 'no such file' }
  }
  const inside = relative(base, file)
  if (inside === '' || inside.startsWith('..') || isAbsolute(inside))
    return { refused: 'bad', why: 'not a path inside the Domain' }
  const info = await stat(file)
  if (!info.isFile()) return { refused: 'missing', why: 'no such file' }
  if (info.size > CODE_LIMIT) return { refused: 'bad', why: 'too long to show' }
  return { text: await Bun.file(file).text() }
}

/** `GET /code?path=<Domain-relative path>`: `{ path, text }`. */
export async function handleCodeRoute({
  req,
  url,
  rest,
  handle,
}: DomainRouteContext): Promise<Response | undefined> {
  if (rest !== '/code' || req.method !== 'GET') return undefined
  if (url.searchParams.has(LIVE_PARAM)) return notFound()
  const path = url.searchParams.get('path') ?? ''
  const read = await codeFile(handle.root, path)
  if ('text' in read) return json({ path, text: read.text })
  return read.refused === 'missing' ? notFound() : badRequest(read.why)
}
