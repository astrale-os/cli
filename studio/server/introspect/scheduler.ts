/**
 * One process-wide gate around schema work, shared by startup indexing and browser reads. Each job
 * starts on a turn of the event loop of its own: a job may run long without awaiting anything (a
 * Domain read warm from disk does), and requests that arrived meanwhile, a reader's among them,
 * are answered before the next one starts.
 */

import type { IntrospectionPriority } from '../../shared/contracts/runtime'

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
  readonly concurrency: number
  private active = new Set<Job>()
  private readers: Job[] = []
  private background: Job[] = []
  private drainQueued = false

  constructor(concurrency = 2) {
    if (!Number.isInteger(concurrency) || concurrency < 1) {
      throw new Error('introspection concurrency must be a positive integer')
    }
    this.concurrency = concurrency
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
    setImmediate(() => {
      this.drainQueued = false
      this.drain()
    })
  }

  private drain(): void {
    while (this.active.size < this.concurrency) {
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

/**
 * How many reads of Domains run at once: two, unless `DOMAIN_STUDIO_CONCURRENCY` names another
 * positive number (the bench's constrained run sets one, as a machine with few cores would want).
 */
export const INTROSPECTION_CONCURRENCY = concurrencyFrom(process.env.DOMAIN_STUDIO_CONCURRENCY)

function concurrencyFrom(value: string | undefined): number {
  const count = Number(value)
  return value !== undefined && Number.isInteger(count) && count >= 1 ? count : 2
}

export const introspectionScheduler = new IntrospectionScheduler(INTROSPECTION_CONCURRENCY)
