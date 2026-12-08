import { realpathSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The Studio the CLI embeds: the root of the `@astrale-os/studio` package the CLI depends on, by its
 * real path. Its client is built and read there.
 */
export const STUDIO_PACKAGE = dirname(
  realpathSync(fileURLToPath(import.meta.resolve('@astrale-os/studio/package.json'))),
)
