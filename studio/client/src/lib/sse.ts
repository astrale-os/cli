import type { StudioEvent } from '@shared/contracts/runtime'

import { useEffect, useRef } from 'react'

import { PAGE_ID } from './page'

/** One `text/event-stream` frame's data lines, joined; comments (keepalives) and other fields skipped. */
function frameData(frame: string): string | undefined {
  const data = frame
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(line.startsWith('data: ') ? 6 : 5))
  return data.length > 0 ? data.join('\n') : undefined
}

/**
 * Read the events stream once, handing each event to `heard`, until it ends, fails or `abort`
 * fires. Read with `fetch`, not `EventSource`, so the request carries the page's session like any
 * other (lib/session.ts). It names the page: the Studio hears the page is gone when it ends.
 */
async function readStream(
  heard: (event: StudioEvent) => void,
  abort: AbortSignal,
  connected: () => void,
): Promise<void> {
  const response = await fetch(`/api/events?page=${PAGE_ID}`, {
    headers: { accept: 'text/event-stream' },
    cache: 'no-store',
    mode: 'same-origin',
    redirect: 'error',
    signal: abort,
  })
  if (!response.ok || !response.body) throw new Error(`events stream: HTTP ${response.status}`)
  connected()
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    pending += value.replace(/\r\n?/g, '\n')
    for (let at = pending.indexOf('\n\n'); at >= 0; at = pending.indexOf('\n\n')) {
      const data = frameData(pending.slice(0, at))
      pending = pending.slice(at + 2)
      if (data === undefined) continue
      try {
        heard(JSON.parse(data) as StudioEvent)
      } catch {
        /* ignore malformed frames */
      }
    }
  }
}

/**
 * Subscribe to the studio's server-sent event stream.
 *
 * The stream is tied to MOUNT (empty deps + a handler ref), NOT to `onEvent`'s identity —
 * otherwise any render that changes the callback reference would close and reopen it, and since
 * the stream has no replay, live agent frames emitted during that gap would be lost. A stream
 * that ends or fails (backend/harness restart) is opened again with capped backoff. On every
 * (re)connect the server sends a `hello` frame the consumer can use to resync missed state.
 */
export function useEventStream(onEvent: (e: StudioEvent) => void) {
  const cb = useRef(onEvent)
  useEffect(() => {
    cb.current = onEvent
  })

  useEffect(() => {
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let backoff = 1000

    const open = () => {
      void readStream(
        (event) => cb.current(event),
        abort.signal,
        () => (backoff = 1000),
      )
        .catch(() => {})
        .finally(() => {
          if (abort.signal.aborted) return
          timer = setTimeout(open, backoff)
          backoff = Math.min(backoff * 2, 15000)
        })
    }

    open()
    return () => {
      abort.abort()
      clearTimeout(timer)
    }
  }, [])
}
