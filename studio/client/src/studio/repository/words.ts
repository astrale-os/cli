/**
 * The Project's folder in the words the header's folder crumb and the Project page read. Pure:
 * every function takes what the server read and returns words.
 */

import type { ProjectFolder } from '@shared/contracts/repository'

/**
 * The browser tab's title: what is read, then the Project. `issues.astrale.ai — shop`; at the
 * Project level, `shop`.
 */
export function tabTitle(folder: ProjectFolder | undefined, reading?: string): string {
  if (folder === undefined) return reading ?? 'Domain Studio'
  return reading === undefined ? folder.name : `${reading} — ${folder.name}`
}

/**
 * A path short enough for one line: its start, an ellipsis, and as many of its last folders as
 * fit in `max` characters; the last one always, whatever its length.
 * `~/Documents/astrale/cli/studio/e2e/fixture` → `~/…/studio/e2e/fixture`.
 */
export function trimPath(path: string, max = 36): string {
  if (path.length <= max) return path
  const parts = path.split('/')
  const head = parts[0] === '~' ? '~/…' : '/…'
  const kept: string[] = []
  for (let at = parts.length - 1; at > 0; at--) {
    const next = [parts[at]!, ...kept]
    if (kept.length > 0 && `${head}/${next.join('/')}`.length > max) break
    kept.unshift(parts[at]!)
  }
  return `${head}/${kept.join('/')}`
}
