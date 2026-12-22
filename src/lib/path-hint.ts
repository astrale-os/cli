import { Path, type PathError } from '@astrale-os/sdk/graph/path'

/**
 * What to write instead of a Path missing its prefix: `@id` for a Node id, `/:origin` for a Domain.
 * Each is offered only when it parses; an id with a dot can read as both.
 */
export function pathHint(error: PathError): string | undefined {
  if (error.diagnostics[0]?.code !== 'PATH_UNKNOWN_FORM') return undefined
  const meant = [`@${error.input}`, `/:${error.input}`].filter(isPath)
  return meant.length === 0 ? undefined : `Did you mean ${meant.join(' or ')}?`
}

function isPath(value: string): boolean {
  try {
    Path.parse(value)
    return true
  } catch {
    return false
  }
}
