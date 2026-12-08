/**
 * A tiny server-sent-events hub. One-directional server→client; the
 * studio is read-only so the client never pushes here (it uses POST). What is broadcast is also
 * heard inside the server by its observers (`observe`).
 */
import type { StudioEvent } from '../../shared/contracts/runtime'

const encoder = new TextEncoder()
const clients = new Map<number, ReadableStreamDefaultController<Uint8Array>>()
let nextId = 1

/** A stream to one client, greeted with `domains`; `ended` hears its end, once. */
export function sseResponse(domains: string[], ended?: () => void): Response {
  let id = 0
  let keepalive: ReturnType<typeof setInterval> | undefined
  let heard = ended
  const end = () => {
    clearInterval(keepalive)
    clients.delete(id)
    const hear = heard
    heard = undefined
    hear?.()
  }
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      id = nextId++
      clients.set(id, controller)
      controller.enqueue(encoder.encode(frame({ type: 'hello', domains })))
      // keepalive comment every 20s — long agent turns can go minutes between
      // events; without this the connection is idle and gets dropped.
      keepalive = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(': keepalive\n\n'))
        } catch {
          end()
        }
      }, 20_000)
    },
    cancel: end,
  })
  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
    },
  })
}

const observers = new Set<(event: StudioEvent) => void>()

/** Hears every event broadcast from now on, inside this server, until the returned stop. */
export function observe(listener: (event: StudioEvent) => void): () => void {
  observers.add(listener)
  return () => observers.delete(listener)
}

/** Broadcast an event and report how many clients were registered at dispatch start. */
export function broadcast(event: StudioEvent): number {
  for (const listener of observers) listener(event)
  const recipients = clients.size
  const payload = encoder.encode(frame(event))
  for (const [id, c] of clients) {
    try {
      c.enqueue(payload)
    } catch {
      clients.delete(id)
    }
  }
  return recipients
}

function frame(event: StudioEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`
}
