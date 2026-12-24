import { Path, type PathError } from '@astrale-os/sdk/graph/path'

/**
 * What to write instead of a Path missing its prefix: `@id` for a Node id, `/:origin` for a Domain.
 * Each is offered only when it parses; an id with a dot can read as both.
 * A Domain origin that does not read shows the Path received: zsh cuts `$ORIGIN:class` silently.
 */
export function pathHint(error: PathError): string | undefined {
  const code = error.diagnostics[0]?.code
  if (code === 'PATH_INVALID_ORIGIN')
    return `The CLI received ${error.input}. In a script, write a variable before ":" with braces, \${ORIGIN}: zsh reads $ORIGIN:c as a modifier.`
  if (code !== 'PATH_UNKNOWN_FORM') return undefined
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
