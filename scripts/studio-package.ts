import { existsSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The Studio the CLI embeds: the root of the `@astrale-os/studio` package the CLI depends on, by its
 * real path. Its client is read there.
 */
export const STUDIO_PACKAGE = dirname(
  realpathSync(fileURLToPath(import.meta.resolve('@astrale-os/studio/package.json'))),
)

/**
 * Whether that Studio is a source checkout, linked in with `pnpm studio:link`, whose client the CLI
 * builds; the published package ships its client built (`client/dist`) and no Vite configuration.
 */
export function studioIsSource(studio: string = STUDIO_PACKAGE): boolean {
  return existsSync(join(studio, 'vite.config.ts'))
}
