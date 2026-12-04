/** An instance's name as a request carries it, checked before anything acts on it. */
import { asString } from '../json'
import { operandProblem } from '../process'

/**
 * An instance as the CLI names one, a bookmark's name or a slug: letters, digits, `_`, `.` and
 * `-`, never first, so it never reads as an option.
 */
const INSTANCE_NAME = /^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,127}$/u

/** The instance a request names, or why it is refused. */
export function liveInstanceOf(value: unknown): string | { problem: string } {
  const name = (asString(value) ?? '').trim()
  const problem = operandProblem(name, 'the instance name')
  if (problem) return { problem }
  if (!INSTANCE_NAME.test(name))
    return { problem: `the instance name ${JSON.stringify(name)} is not one the CLI gives` }
  return name
}
