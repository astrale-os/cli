/**
 * Process groups, by id: whether one has a member left, and how one is put down. The Studio puts
 * down the groups it holds (process.ts); `astrale studio` puts down those of a server that died
 * holding them, as the server reported them on their channel.
 *
 * A group id is its leader's pid. The system gives no new process an id that a live group still
 * holds, so a group is signalled only while it is known to be held, and let go once found empty.
 */

/** Whether process group `pgid` has a member left. */
export function groupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export function signalId(pgid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pgid, signal)
  } catch {
    /* already empty */
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Within `ms`, every group of `pgids` is empty; answers those that are not. */
async function emptyWithin(pgids: readonly number[], ms: number): Promise<number[]> {
  const deadline = Date.now() + ms
  let left = pgids.filter(groupAlive)
  while (left.length > 0 && Date.now() < deadline) {
    await pause(25)
    left = left.filter(groupAlive)
  }
  return left
}

/**
 * Put down every group of `pgids`: SIGTERM, SIGKILL to those left after `graceMs`, then wait for
 * SIGKILL to land. Answers the groups whose end could not be confirmed (none, unless a member
 * cannot be signalled).
 */
export async function putDownGroups(pgids: readonly number[], graceMs: number): Promise<number[]> {
  const alive = pgids.filter(groupAlive)
  if (alive.length === 0) return []
  for (const pgid of alive) signalId(pgid, 'SIGTERM')
  const stubborn = await emptyWithin(alive, graceMs)
  for (const pgid of stubborn) signalId(pgid, 'SIGKILL')
  return emptyWithin(stubborn, 1_000)
}
