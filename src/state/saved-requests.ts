import type { z } from 'zod'

import { chmod, mkdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { atomicWrite } from './files'

/** No saved request comes near it: a larger file is not one. */
const MAXIMUM_BYTES = 1_000_000

/**
 * Requests that can change something, each kept on this machine from before it is sent until its
 * outcome is known, so that the very same request can be sent again. One file per request, which
 * only its owner can read and which never holds a credential. An `id` is a UUID its caller admitted.
 */
export interface SavedRequests<Request> {
  /** The file that holds the request saved as `id`, to name to a person who wants to drop it. */
  readonly path: (id: string) => string
  /** The request saved as `id`; rejects when there is none, or when it cannot be read back whole. */
  readonly read: (id: string) => Promise<Request>
  readonly save: (id: string, request: Request) => Promise<void>
  readonly forget: (id: string) => Promise<void>
}

/** The requests saved in one directory, each read back only as `schema` admits it. */
export function savedRequests<Schema extends z.ZodType>(
  directory: string,
  schema: Schema,
): SavedRequests<z.infer<Schema>> {
  const path = (id: string) => join(directory, `${id}.json`)
  return Object.freeze({
    path,
    read: async (id: string) => {
      if ((await stat(path(id))).size > MAXIMUM_BYTES) throw new RangeError('Oversized request')
      return schema.parse(JSON.parse(await readFile(path(id), 'utf8')))
    },
    save: async (id: string, request: z.infer<Schema>) => {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      await chmod(directory, 0o700)
      await atomicWrite(path(id), `${JSON.stringify(schema.parse(request))}\n`)
    },
    forget: (id: string) => rm(path(id), { force: true }),
  })
}
