/**
 * Routes of the read-only Kernel Domain (`/api/domain/@kernel/…`). It answers the reads a
 * schema canvas makes of any Domain: bundle, anatomy, comments and layout. Its bundle and anatomy
 * are read from the source the reader asked for (`server/source`). Its layout is the reader's,
 * kept on this machine. Every other write is refused before it reaches here (`readOnlyRefusal` in
 * `api.ts`).
 */
import { join } from 'node:path'

import { getKernelBundle } from '../introspect/kernel'
import { requestedSource } from '../source'
import { studioHome } from '../state/home'
import { badRequest, json, notFound, readJsonRecord } from './http'
import { handleLayoutRoute } from './layout'

/** Machine-side state of the Kernel canvas: a machine state root, written as it is. */
export function kernelStateRoot(): string {
  return join(studioHome(), 'kernel')
}

export async function handleKernelRoute(req: Request, url: URL, rest: string): Promise<Response> {
  const root = kernelStateRoot()

  if ((rest === '/bundle' || rest === '/anatomy') && req.method === 'GET') {
    const source = requestedSource(url)
    if ('problem' in source) return badRequest(source.problem)
    const target = { kind: 'kernel' } as const
    return json(await (rest === '/bundle' ? source.bundle(target) : source.anatomy(target)))
  }

  if (rest === '/comments' && req.method === 'GET') {
    const bundle = await getKernelBundle()
    return json({ schemaVersion: bundle.renderFingerprint, comments: [] })
  }

  if (rest === '/layout')
    return handleLayoutRoute(
      req,
      root,
      req.method === 'POST' ? await readJsonRecord(req) : {},
      async () => (await getKernelBundle()).renderFingerprint,
    )

  return notFound()
}
