import { fileURLToPath } from 'node:url'

/**
 * This CLI's Studio host from source (`server.ts`): what `astrale studio --dev` runs under
 * `bun --watch`, wherever the Studio checkout it serves lives.
 */
export function devServerPath(): string {
  return fileURLToPath(new URL('./server.ts', import.meta.url))
}
