/**
 * How far the Studio is in reading the Project's Domains, as its server says (`IndexProgress`):
 * `GET /api/launch` once, then each `index` event, and again on a reconnect. The time left it
 * names counts from when it was heard, so each is kept with that moment and counted down here.
 */

import type { IndexProgress } from '@shared/contracts/launch'

import { type QueryClient, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { api, qk } from './api'
import { durationWords } from './elapsed'

/** Progress as the page heard it, `heardAt` on `performance.now()`'s clock. */
export interface HeardProgress extends IndexProgress {
  heardAt: number
}

const heard = (index: IndexProgress | null | undefined): HeardProgress | null =>
  index ? { ...index, heardAt: performance.now() } : null

/** The index under way, as last heard; null when none is. */
export function useIndexProgress(): HeardProgress | null {
  const { data } = useQuery({
    queryKey: qk.index,
    queryFn: async () => heard((await api.launch()).index),
    staleTime: Infinity,
  })
  return data ?? null
}

/** An `index` event: newer than any read of `/api/launch` still on its way. */
export function putIndexProgress(client: QueryClient, index: IndexProgress | null): void {
  void client.cancelQueries({ queryKey: qk.index })
  client.setQueryData(qk.index, heard(index))
}

/**
 * The time left at `now`, in words: the estimate heard, counted down since; none when the server
 * gave none, or once it has run out (the server takes it back when it lapses).
 */
export function timeLeftWords(progress: HeardProgress, now: number): string | undefined {
  if (progress.remainingMs === undefined) return undefined
  const left = progress.remainingMs - (now - progress.heardAt)
  return left > 0 ? `about ${durationWords(Math.ceil(left / 1000) * 1000)} left` : undefined
}

/** `performance.now()`, every `everyMs` while `running`. */
export function useNow(running: boolean, everyMs = 1000): number {
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    if (!running) return
    setNow(performance.now())
    const timer = setInterval(() => setNow(performance.now()), everyMs)
    return () => clearInterval(timer)
  }, [running, everyMs])
  return now
}
