/**
 * Single questions gathered into one: every key asked within `windowMs` of the first waiting one
 * goes into one call of `run`, at most `limit` keys per call, each key once. A key `run` leaves
 * unanswered is answered `missing(key)`; a call that throws answers each of its keys that way.
 */
export function createBatcher<V>(options: {
  windowMs: number
  limit: number
  run: (keys: readonly string[]) => Promise<ReadonlyMap<string, V>>
  missing: (key: string, error?: unknown) => V
}): (key: string) => Promise<V> {
  let waiting = new Map<string, Array<(answer: V) => void>>()
  let timer: ReturnType<typeof setTimeout> | undefined

  const flush = () => {
    timer = undefined
    const batch = waiting
    waiting = new Map()
    const keys = [...batch.keys()]
    for (let first = 0; first < keys.length; first += options.limit) {
      const slice = keys.slice(first, first + options.limit)
      const answer = (key: string, value: V) => {
        for (const resolve of batch.get(key) ?? []) resolve(value)
      }
      options.run(slice).then(
        (answers) => {
          for (const key of slice) answer(key, answers.get(key) ?? options.missing(key))
        },
        (error: unknown) => {
          for (const key of slice) answer(key, options.missing(key, error))
        },
      )
    }
  }

  return (key) =>
    new Promise<V>((resolve) => {
      const readers = waiting.get(key)
      if (readers) readers.push(resolve)
      else waiting.set(key, [resolve])
      timer ??= setTimeout(flush, options.windowMs)
    })
}
