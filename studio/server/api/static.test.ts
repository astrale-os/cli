import { afterEach, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { STUDIO_VIEW_PORTS, studioViewOrigins } from '../../shared/contracts/launch'
import { shellPolicy, staticFiles } from './static'

const roots: string[] = []

afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true })
})

/** A build folder the way Vite leaves one: a shell pointing at one hashed bundle. */
function build(hash: string, dist?: string): string {
  const root = dist ?? mkdtempSync(join(tmpdir(), 'studio-static-'))
  if (!dist) roots.push(root)
  mkdirSync(join(root, 'assets'), { recursive: true })
  writeFileSync(join(root, 'assets', `index-${hash}.js`), `console.log('${hash}')`)
  writeFileSync(
    join(root, 'index.html'),
    `<!doctype html><script type="module" src="/assets/index-${hash}.js"></script>`,
  )
  return root
}

const browser = (path: string) =>
  new Request(`http://127.0.0.1${path}`, { headers: { 'accept-encoding': 'gzip, br' } })

async function read(response: Response): Promise<string> {
  const bytes = new Uint8Array(await response.arrayBuffer())
  return new TextDecoder().decode(
    response.headers.get('content-encoding') === 'gzip' ? Bun.gunzipSync(bytes) : bytes,
  )
}

test('a rebuild while the server runs reaches the browser, shell and all', async () => {
  const dist = build('AAAAAAAA')
  const serve = staticFiles(dist)

  const first = serve('/', browser('/'))
  expect(first.headers.get('content-encoding')).toBe('gzip')
  expect(first.headers.get('cache-control')).toBe('no-store')
  expect(await read(first)).toContain('/assets/index-AAAAAAAA.js')

  // the rebuild rewrites the shell in place, same length, and moves the bundle
  rmSync(join(dist, 'assets'), { recursive: true })
  build('BBBBBBBB', dist)
  const later = new Date(Date.now() + 5_000)
  utimesSync(join(dist, 'index.html'), later, later)

  const next = serve('/', browser('/'))
  expect(await read(next)).toContain('/assets/index-BBBBBBBB.js')
  // and the bundle it names is there, cached for good under its new name
  const bundle = serve('/assets/index-BBBBBBBB.js', browser('/assets/index-BBBBBBBB.js'))
  expect(bundle.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
  expect(await read(bundle)).toBe("console.log('BBBBBBBB')")
})

test('a path that names no file is the shell; a client that takes no gzip gets it plain', async () => {
  const serve = staticFiles(build('CCCCCCCC'))
  const deep = serve('/workspace/schema', browser('/workspace/schema'))
  expect(deep.headers.get('content-type')).toBe('text/html')
  expect(await read(deep)).toContain('/assets/index-CCCCCCCC.js')
  const plain = serve('/', new Request('http://127.0.0.1/'))
  expect(plain.headers.get('content-encoding')).toBeNull()
  expect(await read(plain)).toContain('/assets/index-CCCCCCCC.js')
})

test('a shell handed markup for its head carries it there, uncompressed, uncached, naming a referrer to its own origin alone', async () => {
  const dist = build('DDDDDDDD')
  const serve = staticFiles(dist)
  const meta = '<meta name="a" content="b">'
  const handed = serve('/', browser('/'), meta)
  expect(handed.headers.get('content-encoding')).toBeNull()
  expect(handed.headers.get('cache-control')).toBe('no-store')
  expect(handed.headers.get('referrer-policy')).toBe('same-origin')
  // a shell with no <head> takes it after its doctype, never ahead of it
  expect(await handed.text()).toStartWith(`<!doctype html>${meta}<script`)
  writeFileSync(join(dist, 'index.html'), '<!DOCTYPE html><html><head lang="en"><title>S</title>')
  expect(await serve('/', browser('/'), meta).text()).toBe(
    `<!DOCTYPE html><html><head lang="en">${meta}<title>S</title>`,
  )
  // an asset is never handed anything
  const bundle = serve('/assets/index-DDDDDDDD.js', browser('/assets/index-DDDDDDDD.js'), meta)
  expect(await read(bundle)).toBe("console.log('DDDDDDDD')")
})

test('the shell carries its policy: its own scripts, by hash for those written inline, and loopback previews', async () => {
  const dist = build('EEEEEEEE')
  const paint = "document.documentElement.classList.add('dark')"
  writeFileSync(
    join(dist, 'index.html'),
    `<!doctype html><head><script>${paint}</script>` +
      '<script type="module" crossorigin src="/assets/index-EEEEEEEE.js"></script></head>',
  )
  const serve = staticFiles(dist)
  const hash = `'sha256-${createHash('sha256').update(paint).digest('base64')}'`
  const policy = shellPolicy(await read(serve('/', browser('/'))))

  for (const shell of [serve('/', browser('/')), serve('/x', browser('/x'), '<meta name="a">')]) {
    expect(shell.headers.get('content-security-policy')).toBe(policy)
    expect(shell.headers.get('x-content-type-options')).toBe('nosniff')
  }
  const directives = new Map(
    policy.split('; ').map((directive) => {
      const [name, ...sources] = directive.split(' ')
      return [name, sources.join(' ')]
    }),
  )
  // the inline script by its hash alone: no 'unsafe-inline', and nothing evaluated
  expect(directives.get('script-src')).toBe(`'self' ${hash}`)
  expect(directives.get('connect-src')).toBe("'self'")
  // the View previews' origins alone: no other loopback port is framed
  expect(directives.get('frame-src')).toBe(studioViewOrigins().join(' '))
  expect(studioViewOrigins()).toHaveLength(STUDIO_VIEW_PORTS.count)
  expect(studioViewOrigins()[0]).toBe(`http://127.0.0.1:${STUDIO_VIEW_PORTS.first}`)
  expect(directives.get('img-src')).toBe("'self' data: blob:")
  expect(directives.get('object-src')).toBe("'none'")
  expect(directives.get('frame-ancestors')).toBe("'none'")

  // a rebuild that changes the inline script changes the hash
  writeFileSync(join(dist, 'index.html'), '<!doctype html><script>void 0</script>')
  const later = new Date(Date.now() + 5_000)
  utimesSync(join(dist, 'index.html'), later, later)
  expect(serve('/', browser('/')).headers.get('content-security-policy')).toContain(
    `'sha256-${createHash('sha256').update('void 0').digest('base64')}'`,
  )

  // an asset is served as its type, never sniffed, under the shell's policy without its inline
  // scripts: opened as a document, it runs none of its own
  const bundle = serve('/assets/index-EEEEEEEE.js', browser('/assets/index-EEEEEEEE.js'))
  expect(bundle.headers.get('x-content-type-options')).toBe('nosniff')
  expect(bundle.headers.get('content-security-policy')).toBe(shellPolicy(''))
  expect(shellPolicy('')).toContain("script-src 'self';")
})
