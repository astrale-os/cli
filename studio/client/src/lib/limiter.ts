/**
 * A queue of tasks, `slots` at a time. An urgent task goes ahead of the waiting ones, and
 * `reserved` of the slots are kept for urgent tasks: an urgent task never waits behind a full set
 * of others.
 */
export function createLimiter(slots: number, reserved = 0) {
  let running = 0
  const urgent: Array<() => void> = []
  const waiting: Array<() => void> = []
  // a task arriving or ending frees at most one slot: at most one task starts
  const startNext = () => {
    const next =
      urgent.length > 0 && running < slots
        ? urgent.shift()
        : waiting.length > 0 && running < slots - reserved
          ? waiting.shift()
          : undefined
    if (!next) return
    running += 1
    next()
  }
  return async function run<T>(task: () => Promise<T>, isUrgent = false): Promise<T> {
    await new Promise<void>((resolve) => {
      ;(isUrgent ? urgent : waiting).push(resolve)
      startNext()
    })
    try {
      return await task()
    } finally {
      running -= 1
      startNext()
    }
  }
}
