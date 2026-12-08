/**
 * Start the real Studio server against the canonical browser fixture.
 */
import { join } from 'node:path'

import { e2ePort as port, studioRoot } from './dist'
import { fixture, studioEnv } from './studio-env'

const serverEntry = join(studioRoot, 'server', 'index.ts')
const astraleHome = join(studioRoot, 'test-results', 'astrale-home')

const child = Bun.spawn([process.execPath, serverEntry, fixture, '--port', port, '--no-open'], {
  cwd: studioRoot,
  env: studioEnv({ executable: process.execPath, home: astraleHome }),
  stdin: 'ignore',
  stdout: 'inherit',
  stderr: 'inherit',
})

const stop = (): void => child.kill('SIGTERM')
process.once('SIGINT', stop)
process.once('SIGTERM', stop)

process.exit(await child.exited)
