/**
 * The Finder's and the identity finder's sources over an instance, read live as one reader: its
 * root, or the identity View as chose. Each method is one read the Studio server runs
 * (`/api/live/read`) as that reader; the reads asked in the same moment travel together, as the
 * identity finder asks one per kind of Identity at once.
 *
 * One object per reader: the Finder reads another object as another graph. A read the instance
 * refuses the reader fails with `NoAccess`: what that reader may not see, not a failure. One it
 * cannot make as the reader at all fails with `ViewRefused`: what the reader sees is not known.
 */

import type { FinderSource } from '@astrale-os/ui/finder'
import type { IdentityFinderSource } from '@astrale-os/ui/identity-finder'

import {
  type LiveAnswer,
  type LiveCall,
  type LiveCount,
  type LiveFiles,
  type LiveGraph,
  type LivePaths,
  type LivePolicyCheck,
  type LiveReach,
  type LiveReader,
  type LiveSeen,
  type LiveSource,
  type LiveStep,
  readerKey,
} from '@shared/contracts/live'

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

/** The instance refused the reader access to what was read. */
class NoAccess extends Error {
  override readonly name = 'NoAccess'
}

export const isNoAccess = (error: unknown): boolean => error instanceof NoAccess

/**
 * The instance refused to view it as the reader at all, as it refuses an identity that does not
 * sign in: what the reader may read is not known.
 */
class ViewRefused extends Error {
  override readonly name = 'ViewRefused'
}

export const isViewRefused = (error: unknown): boolean => error instanceof ViewRefused

function createReader({ instance, as }: LiveReader) {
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
        body: JSON.stringify({ instance, as, calls: batch.map((one) => one.call) }),
        signal: controller.signal,
      })
      if (!response.ok) throw new Error((await response.text()) || response.statusText)
      const answers = (await response.json()) as LiveAnswer[]
      batch.forEach((one, index) => {
        const answer = answers[index]
        if (answer?.ok) one.resolve(answer.value)
        else if (answer?.denied) one.reject(new NoAccess(answer.error))
        else if (answer?.refused) one.reject(new ViewRefused(answer.error))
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

export type { LiveCount }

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
    /** which Properties of a Class hold a file, its ancestors' included, by Property key */
    files(input: { class: string; signal: AbortSignal }): Promise<LiveFiles>
    /** which of some Nodes the reader reads, and the values withheld from it */
    seen(input: {
      ids: readonly string[]
      values?: boolean
      signal: AbortSignal
    }): Promise<LiveSeen>
    /** how many Nodes the reader reaches from one, along each step */
    reach(input: {
      id: string
      steps: readonly LiveStep[]
      signal: AbortSignal
    }): Promise<LiveReach>
    /** whether the reader satisfies each Policy check, as the Kernel decides */
    can(input: {
      checks: readonly LivePolicyCheck[]
      signal: AbortSignal
    }): Promise<readonly boolean[]>
    /** the Node each core path names, as the reader reads it */
    paths(input: { paths: readonly string[]; signal: AbortSignal }): Promise<LivePaths>
  }
}

const sources = new Map<string, LiveSources>()

/** The reader's sources, the same objects until the reader is released. */
export function liveSourcesOf(reader: LiveReader): LiveSources {
  const key = readerKey(reader)
  const kept = sources.get(key)
  if (kept) return kept
  const read = createReader(reader)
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
      files: (input) => read('graph', 'files', input),
      seen: (input) => read('graph', 'seen', input),
      reach: (input) => read('graph', 'reach', input),
      can: (input) => read('graph', 'can', input),
      paths: (input) => read('graph', 'paths', input),
    },
  }
  sources.set(key, made)
  return made
}

/**
 * View as left `reader`: the server closes its session and drops its credential at once, and its
 * sources go. A keepalive fetch outlives the page like a beacon, and carries the page's session,
 * which an app's Studio asks of every request (`lib/session.ts`). The server drops an idle session
 * on its own should it never arrive.
 */
export function releaseReader(reader: LiveReader): void {
  sources.delete(readerKey(reader))
  void fetch('/api/live/release', {
    method: 'POST',
    keepalive: true,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ instance: reader.instance, as: reader.as }),
  }).catch(() => {})
}
