/** One process-wide gate around schema work, shared by startup indexing and browser reads. */

import type { IntrospectionPriority } from '../../shared/contracts/runtime'

import { engineSize } from '../engine/capacity'

export interface ScheduledWork<T> {
  readonly promise: Promise<T>
  /** Move work that has not started yet ahead of background indexing. */
  promote(): void
}

interface Job<T = unknown> {
  readonly run: () => Promise<T> | T
  readonly resolve: (value: T | PromiseLike<T>) => void
  readonly reject: (reason?: unknown) => void
  readonly queuedAt: number
  readonly onStart?: (waitMs: number) => void
  priority: IntrospectionPriority
  started: boolean
}

export class IntrospectionScheduler {
  private readonly limit: () => number
  private active = new Set<Job>()
  private readers: Job[] = []
  private background: Job[] = []
  private drainQueued = false

  /** `concurrency`: how many jobs run at once, or what says so each time one could start. */
  constructor(concurrency: number | (() => number) = 2) {
    const valid = (count: number) => {
      if (!Number.isInteger(count) || count < 1) {
        throw new Error('introspection concurrency must be a positive integer')
      }
      return count
    }
    if (typeof concurrency === 'number') {
      const count = valid(concurrency)
      this.limit = () => count
    } else {
      this.limit = () => valid(concurrency())
    }
  }

  get concurrency(): number {
    return this.limit()
  }

  schedule<T>(
    priority: IntrospectionPriority,
    run: () => Promise<T> | T,
    onStart?: (waitMs: number) => void,
  ): ScheduledWork<T> {
    let resolve!: (value: T | PromiseLike<T>) => void
    let reject!: (reason?: unknown) => void
    const promise = new Promise<T>((res, rej) => {
      resolve = res
      reject = rej
    })
    const job: Job<T> = {
      priority,
      run,
      resolve,
      reject,
      queuedAt: performance.now(),
      ...(onStart ? { onStart } : {}),
      started: false,
    }
    this.queue(priority).push(job as Job)
    this.requestDrain()

    return {
      promise,
      promote: () => {
        if (job.started || job.priority === 'reader') return
        const index = this.background.indexOf(job as Job)
        if (index < 0) return
        this.background.splice(index, 1)
        job.priority = 'reader'
        this.readers.push(job as Job)
        this.requestDrain()
      },
    }
  }

  private queue(priority: IntrospectionPriority): Job[] {
    return priority === 'reader' ? this.readers : this.background
  }

  private requestDrain(): void {
    if (this.drainQueued) return
    this.drainQueued = true
    queueMicrotask(() => {
      this.drainQueued = false
      this.drain()
    })
  }

  private drain(): void {
    const concurrency = this.concurrency
    while (this.active.size < concurrency) {
      const job = this.readers.shift() ?? this.background.shift()
      if (!job) return
      job.started = true
      this.active.add(job)
      job.onStart?.(performance.now() - job.queuedAt)
      Promise.resolve()
        .then(job.run)
        .then(job.resolve, job.reject)
        .finally(() => {
          this.active.delete(job)
          this.requestDrain()
        })
    }
  }
}

/** Reads of Domains run as many at once as the engine analyses (`engineSize`). */
export const introspectionScheduler = new IntrospectionScheduler(() => engineSize())
