import { spawnSync } from 'node:child_process'

/**
 * Release tooling calls `gh` synchronously, so Node holds each call's whole output and kills `gh`
 * once it passes this many bytes. A call therefore asks only for what it reads: `--jq` on every
 * `gh api`, named `--json` fields on `gh release view`. The whole comparison of beta.188 with
 * beta.189 alone was 1,089,455 bytes.
 */
export const GH_OUTPUT_LIMIT = 1024 * 1024

/** `gh` at `command`: each call returns everything the process reported, and never throws. */
export function ghRunner(command = 'gh') {
  return (args, input) => {
    const { status, signal, error, stdout, stderr } = spawnSync(command, args, {
      encoding: 'utf8',
      input,
      maxBuffer: GH_OUTPUT_LIMIT,
    })
    return { status, signal, error, stdout: stdout ?? '', stderr: stderr ?? '' }
  }
}

export const runGh = ghRunner()

/** A call ran, exited 0, and Node kept all of its output. */
export const ghSucceeded = (result) => !result.error && !result.signal && result.status === 0

/** A call GitHub answered with 404. */
export const ghNotFound = (result) => !ghSucceeded(result) && result.stderr.includes('(HTTP 404)')

/** Why a call failed: its spawn error, signal, exit code and stderr, whichever it reported. */
export function ghFailure({ error, signal, status, stderr }) {
  const causes = []
  if (error) {
    causes.push(
      error.code === 'ENOBUFS'
        ? `${error.message}: output over ${GH_OUTPUT_LIMIT} bytes`
        : error.message,
    )
  }
  if (signal) causes.push(`killed by ${signal}`)
  if (Number.isInteger(status)) causes.push(`exit code ${status}`)
  causes.push(stderr?.trim() ? `stderr: ${stderr.trim()}` : 'no stderr')
  return causes.join(', ')
}

/** The output of a call that must succeed; its failure says what the call was for and why. */
export function ghOutput(gh, args, description, input) {
  const result = gh(args, input)
  if (!ghSucceeded(result)) throw new Error(`${description}: ${ghFailure(result)}`)
  return result.stdout
}

/** The JSON printed by a call that must succeed. */
export function ghJson(gh, args, description, input) {
  const stdout = ghOutput(gh, args, description, input)
  try {
    return JSON.parse(stdout)
  } catch (cause) {
    throw new Error(`${description}: gh printed invalid JSON`, { cause })
  }
}
