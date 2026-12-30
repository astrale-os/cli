import net from 'node:net'

/**
 * The ports each test file binds: one band per file, below those an OS hands out on its own
 * (from 32768 on Linux, 49152 on macOS).
 */
export const PORTS = {
  port: { start: 28_000, span: 200 },
  viewPortAllocation: { start: 28_200, span: 200 },
} as const

type Band = (typeof PORTS)[keyof typeof PORTS]

export function listen(port: number): Promise<net.Server> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen({ port, host: '127.0.0.1', exclusive: true }, () => resolve(server))
  })
}

export const close = (server: net.Server) =>
  new Promise<void>((resolve) => server.close(() => resolve()))

export const taken = (error: unknown): boolean =>
  (error as NodeJS.ErrnoException | undefined)?.code === 'EADDRINUSE'

/** Listen on the first port `free` accepts, or on a later one when another process took it. */
export async function listenOnFree(
  { start, span }: Band,
  free: (port: number) => Promise<boolean>,
): Promise<{ readonly port: number; readonly server: net.Server }> {
  for (let port = start; port < start + span; port++) {
    if (!(await free(port))) continue
    try {
      return { port, server: await listen(port) }
    } catch (error) {
      if (!taken(error)) throw error
    }
  }
  throw new Error(`No free port from ${start} to ${start + span - 1}.`)
}
