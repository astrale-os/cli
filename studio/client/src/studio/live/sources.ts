/**
 * The Finder's and the identity finder's sources over an instance, read live as its root. Each
 * method is one read the Studio server runs (`/api/live/read`); the reads asked in the same moment
 * travel together, as the identity finder asks one per kind of Identity at once.
 *
 * One object per instance: the Finder reads another object as another graph.
 */

import type { FinderSource } from '@astrale-os/ui/finder'
import type { IdentityFinderSource } from '@astrale-os/ui/identity-finder'
import type { LiveAnswer, LiveCall, LiveGraph, LiveSource } from '@shared/contracts/live'

/** How long a read waits for others to travel with it. */
const GATHER_MS = 8

interface Pending {
  call: LiveCall
  signal: AbortSignal
  resolve: (value: unknown) => void
  reject: (error: unknown) => void
}

function aborted(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError')
}

function createReader(instance: string) {
  let queue: Pending[] = []
  let timer: ReturnType<typeof setTimeout> | undefined

  async function flush() {
    timer = undefined
    const batch = queue.filter((one) => !one.signal.aborted)
    queue = []
    if (batch.length === 0) return
    // the batch is wanted while any of its reads is
    const controller = new AbortController()
    let wanted = batch.length
    for (const one of batch) {
      one.signal.addEventListener(
        'abort',
        () => {
          one.reject(aborted(one.signal))
          wanted -= 1
          if (wanted === 0) controller.abort()
        },
        { once: true },
      )
    }
    try {
      const response = await fetch('/api/live/read', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ instance, calls: batch.map((one) => one.call) }),
        signal: controller.signal,
      })
      if (!response.ok) throw new Error((await response.text()) || response.statusText)
      const answers = (await response.json()) as LiveAnswer[]
      batch.forEach((one, index) => {
        const answer = answers[index]
        if (answer?.ok) one.resolve(answer.value)
        else one.reject(new Error(answer?.error ?? 'The instance did not answer.'))
      })
    } catch (error) {
      for (const one of batch) one.reject(error)
    }
  }

  return function read<T>(source: LiveSource, method: string, input: object): Promise<T> {
    const { signal, ...rest } = input as { signal: AbortSignal } & Record<string, unknown>
    if (signal.aborted) return Promise.reject(aborted(signal))
    return new Promise<T>((resolve, reject) => {
      queue.push({
        call: { source, method, input: rest },
        signal,
        resolve: resolve as (value: unknown) => void,
        reject,
      })
      timer ??= setTimeout(flush, GATHER_MS)
    })
  }
}

/** A bounded count: `more` means there are more than `value`. */
export interface LiveCount {
  readonly value: number
  readonly more: boolean
}

interface LiveSources {
  finder: FinderSource
  identities: IdentityFinderSource
  /** the graph's own counts: Nodes of Classes, or Edges of relationships, one Query count each */
  graph: {
    count(input: {
      nodes?: readonly string[]
      edges?: readonly string[]
      upTo: number
      signal: AbortSignal
    }): Promise<LiveCount>
    around(input: {
      id: string
      origin: string
      steps: readonly { via: string; direction: 'outgoing' | 'incoming' }[]
      signal: AbortSignal
    }): Promise<LiveGraph>
  }
}

const sources = new Map<string, LiveSources>()

/** The instance's sources, the same objects for as long as the page lives. */
export function liveSourcesOf(instance: string): LiveSources {
  const kept = sources.get(instance)
  if (kept) return kept
  const read = createReader(instance)
  const made: LiveSources = {
    finder: {
      domains: (input) => read('finder', 'domains', input),
      classes: (input) => read('finder', 'classes', input),
      describe: (input) => read('finder', 'describe', input),
      nodes: (input) => read('finder', 'nodes', input),
      count: (input) => read('finder', 'count', input),
      node: (input) => read('finder', 'node', input),
    },
    // no `picture`: a picture is stored bytes the server would have to relay; initials stand in
    identities: {
      kinds: (input) => read('identities', 'kinds', input),
      identities: (input) => read('identities', 'identities', input),
    },
    graph: {
      count: (input) => read('graph', 'count', input),
      around: (input) => read('graph', 'around', input),
    },
  }
  sources.set(instance, made)
  return made
}
