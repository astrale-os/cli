import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { ASTRALE_SYMBOL } from './astrale-mark'

/** The UI library's brand geometry, as the repository's own package installs it. */
const GEOMETRY = resolve(
  import.meta.dir,
  '../../../../node_modules/@astrale-os/ui/dist/brand/geometry.js',
)

describe('the Astrale symbol', () => {
  // Without the UI library installed there is nothing to compare with.
  test.skipIf(!existsSync(GEOMETRY))('is the UI library’s, not a drifted copy', () => {
    const geometry = readFileSync(GEOMETRY, 'utf8')
    expect(geometry).toContain(`SYMBOL_PATH = '${ASTRALE_SYMBOL.path}'`)
    // the `symbol` lockup: the path alone, centred in its square
    const [width, height] = ASTRALE_SYMBOL.viewBox.split(' ').slice(2)
    expect(geometry).toMatch(
      new RegExp(
        `symbol: \\{\\s*width: ${width},\\s*height: ${height},\\s*shapes: \\[symbol\\('${ASTRALE_SYMBOL.transform.replace(/[()]/g, '\\$&')}'\\)\\]`,
      ),
    )
  })
})
