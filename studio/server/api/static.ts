/**
 * static.ts - the built SPA, served from `client/dist`.
 *
 * Vite names every asset after its content (`assets/index-<hash>.js`), so those
 * URLs are immutable and cached for good. The HTML shell is the one file a
 * rebuild rewrites in place: it is never cached, since it is what points the
 * browser at the current bundle.
 *
 * The shell carries the page's content security policy (`shellPolicy`), every other file the same
 * policy without the shell's inline scripts (`FILE_POLICY`: one loaded as a document or a worker
 * runs under it), and every file is served as its own type, never sniffed.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { studioViewOrigins } from '../../shared/contracts/launch'

/** Every file is what its type says it is: no browser reads a file as a script it was not sent as. */
const NOSNIFF = { 'x-content-type-options': 'nosniff' }

/** An inline `<script>` of the shell: one with no `src`, whose text is its code. */
const INLINE_SCRIPT = /<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/giu

/**
 * The content security policy of a shell. The page runs its own files and, of the scripts written
 * into the shell, only those it was built with (by hash: the theme painted before the first
 * frame); it talks to its own origin alone, and frames only the View previews, from the origins
 * View sessions are served on (`studioViewOrigins`), never itself into another page. Styles may be inline: components set them at run time.
 * Images may be read from memory (`blob:`) or written inline (`data:`), never from another origin:
 * markup an agent writes cannot reach out through one.
 */
export function shellPolicy(shell: string): string {
  const hashes = [...shell.matchAll(INLINE_SCRIPT)].map(
    ([, code]) => `'sha256-${createHash('sha256').update(code!, 'utf8').digest('base64')}'`,
  )
  return [
    "default-src 'self'",
    ["script-src 'self'", ...hashes].join(' '),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self'",
    ['frame-src', ...studioViewOrigins()].join(' '),
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ')
}

/**
 * The policy of every file but the shell: the shell's, with no inline script. A file opened as a
 * document (an SVG, say) runs none of its own, and the layout worker runs under the page's terms.
 */
const FILE_POLICY = shellPolicy('')

/**
 * Text files worth gzipping. The client ships ~1.2 MB of JavaScript and CSS, and
 * one compression per file serves every reload, every tab, and - the case that
 * actually hurts - every browser reaching the studio through a tunnel rather
 * than loopback.
 */
const COMPRESSIBLE = /\.(?:js|css|html|json|svg|map)$/u

/** One file's compression, and the version of the file it was made from. */
interface Packed {
  mtimeMs: number
  size: number
  body: ArrayBuffer
}

function acceptsGzip(req: Request): boolean {
  return (req.headers.get('accept-encoding') ?? '').toLowerCase().includes('gzip')
}

/**
 * The built files: an asset by name, else the HTML shell. `head`, when given, is markup the shell
 * carries in its `<head>` for this one load (the session a bootstrap handed it): that shell is
 * neither compressed nor cached, and sends a referrer to its own origin alone (api/guard.ts).
 */
export type StaticFiles = (pathname: string, req: Request, head?: string) => Response

/** Serve the files of one build folder: the assets by name, the shell for every other path. */
export function staticFiles(dist: string): StaticFiles {
  const gzipped = new Map<string, Packed>()

  function staticBody(file: string, req: Request): { body: BodyInit; encoding?: string } {
    if (!acceptsGzip(req) || !COMPRESSIBLE.test(file)) return { body: Bun.file(file) }
    try {
      const { mtimeMs, size } = statSync(file)
      let held = gzipped.get(file)
      // A compression only stands for the bytes it was made from. A rebuild while
      // the server runs rewrites the shell in place, and serving its old copy
      // would point the browser at bundles the rebuild deleted: a blank page.
      if (!held || held.mtimeMs !== mtimeMs || held.size !== size) {
        const packed = Bun.gzipSync(readFileSync(file))
        held = {
          mtimeMs,
          size,
          body: packed.buffer.slice(packed.byteOffset, packed.byteOffset + packed.byteLength),
        }
        gzipped.set(file, held)
      }
      return { body: held.body, encoding: 'gzip' }
    } catch {
      return { body: Bun.file(file) } // unreadable / already streaming fine
    }
  }

  /** The shell's policy, made again only when a rebuild rewrites the shell. */
  let policy: { mtimeMs: number; size: number; value: string } | undefined
  function policyOf(index: string): string {
    const { mtimeMs, size } = statSync(index)
    if (policy?.mtimeMs !== mtimeMs || policy.size !== size)
      policy = { mtimeMs, size, value: shellPolicy(readFileSync(index, 'utf8')) }
    return policy.value
  }

  function staticResponse(file: string, req: Request, headers: Record<string, string>): Response {
    const { body, encoding } = staticBody(file, req)
    return new Response(body, {
      headers: {
        ...NOSNIFF,
        ...headers,
        ...(encoding ? { 'content-encoding': encoding, vary: 'accept-encoding' } : {}),
      },
    })
  }

  return (pathname, req, head) => {
    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\//, '')
    const file = join(dist, rel)
    if (existsSync(file) && !file.endsWith('/') && rel !== 'index.html') {
      // Vite emits content-hashed asset names (index-<hash>.js), so a given URL is
      // immutable - cache it forever. A rebuild produces a NEW name, and the
      // never-cached shell below points the browser at it.
      return staticResponse(file, req, {
        'cache-control': 'public, max-age=31536000, immutable',
        'content-type': Bun.file(file).type,
        'content-security-policy': FILE_POLICY,
      })
    }
    const index = join(dist, 'index.html')
    if (existsSync(index) && head !== undefined) {
      const shell = readFileSync(index, 'utf8')
      // inside the head, else after the doctype: never ahead of it, which would drop the page into quirks mode
      const opening = /<head(?:\s[^>]*)?>/i.exec(shell) ?? /<!doctype[^>]*>/i.exec(shell)
      const at = opening ? opening.index + opening[0].length : 0
      const body = shell.slice(0, at) + head + shell.slice(at)
      return new Response(body, {
        headers: {
          ...NOSNIFF,
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'referrer-policy': 'same-origin',
          'content-security-policy': shellPolicy(body),
        },
      })
    }
    if (existsSync(index)) {
      // NEVER cache the HTML shell: it references the CURRENT hashed bundle. A stale
      // shell would point at an asset a later build deleted → 404 → the app never
      // boots and the page "loads forever". no-store guarantees every load is fresh.
      return staticResponse(index, req, {
        'content-type': 'text/html',
        'cache-control': 'no-store',
        'content-security-policy': policyOf(index),
      })
    }
    return new Response(
      'client not built - run `vite build` (or set DOMAIN_STUDIO_DEV=1 for the Vite dev server)',
      { status: 500 },
    )
  }
}
