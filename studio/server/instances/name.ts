/** An instance's name, and the identity it is viewed as, as a request carries them, checked first. */
import type { LiveReader } from '../../shared/contracts/live'

import { asString } from '../../shared/json'
import { operandProblem } from '../process'

/**
 * An instance as the CLI names one, a bookmark's name or a slug: letters, digits, `_`, `.` and
 * `-`, never first, so it never reads as an option.
 */
const INSTANCE_NAME = /^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,127}$/u

/** A Node id, as the Kernel admits one: 1 to 255 of letters, digits, `.`, `_` and `-`. */
const NODE_ID = /^[A-Za-z0-9._-]{1,255}$/u

/** Whether `value` is a Node id the Kernel admits. */
export const isNodeId = (value: unknown): value is string =>
  typeof value === 'string' && NODE_ID.test(value)

/** The instance a request names, or why it is refused. */
function liveInstanceOf(value: unknown): string | { problem: string } {
  const name = (asString(value) ?? '').trim()
  const problem = operandProblem(name, 'the instance name')
  if (problem) return { problem }
  if (!INSTANCE_NAME.test(name))
    return { problem: `the instance name ${JSON.stringify(name)} is not one the CLI gives` }
  return name
}

/**
 * Whom a request reads `instance` as, or why it is refused: its root when it names no identity,
 * else the identity whose Node id `as` is.
 */
export function liveReaderOf(instance: unknown, as: unknown): LiveReader | { problem: string } {
  const name = liveInstanceOf(instance)
  if (typeof name !== 'string') return name
  if (as === undefined || as === null) return { instance: name }
  if (typeof as !== 'string' || !NODE_ID.test(as))
    return { problem: `${JSON.stringify(as)} is not the id of an identity` }
  return { instance: name, as }
}
