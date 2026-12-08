import type { DomainIntrospectionTiming, IntrospectionPhase } from '../../shared/contracts/runtime'

const latest = new Map<string, IntrospectionTimer>()

const rounded = (duration: number) => Math.round(duration * 10) / 10

/** One queued bundle read, from admission through cache or extraction. */
export class IntrospectionTimer {
  readonly domainId: string
  private phase: IntrospectionPhase = 'queued'
  readonly queuedAt = new Date()
  private readonly queuedClock = performance.now()
  private completedAt?: Date
  private phasesMs: Partial<Record<IntrospectionPhase, number>> = {}
  private result?: DomainIntrospectionTiming['result']

  constructor(domainId: string) {
    this.domainId = domainId
    latest.set(domainId, this)
  }

  start(waitMs: number): void {
    this.phase = 'cache-key'
    this.phasesMs.queued = rounded(waitMs)
  }

  measureSync<T>(phase: Exclude<IntrospectionPhase, 'queued' | 'complete'>, run: () => T): T {
    this.phase = phase
    const started = performance.now()
    try {
      return run()
    } finally {
      this.add(phase, performance.now() - started)
    }
  }

  async measure<T>(
    phase: Exclude<IntrospectionPhase, 'queued' | 'complete'>,
    run: () => Promise<T>,
  ): Promise<T> {
    this.phase = phase
    const started = performance.now()
    try {
      return await run()
    } finally {
      this.add(phase, performance.now() - started)
    }
  }

  finish(result: Exclude<DomainIntrospectionTiming['result'], undefined | 'failed'>): void {
    this.phase = 'complete'
    this.result = result
    this.completedAt = new Date()
    this.report()
  }

  fail(): void {
    this.phase = 'complete'
    this.result = 'failed'
    this.completedAt = new Date()
    this.report()
  }

  snapshot(now = performance.now()): DomainIntrospectionTiming {
    const elapsedMs = this.completedAt
      ? this.completedAt.getTime() - this.queuedAt.getTime()
      : now - this.queuedClock
    return {
      domainId: this.domainId,
      phase: this.phase,
      elapsedMs: rounded(elapsedMs),
      phasesMs: { ...this.phasesMs },
      ...(this.result ? { result: this.result } : {}),
    }
  }

  /** The read is in `phase` now, measured where it runs: its duration is recorded once it ends. */
  enter(phase: Exclude<IntrospectionPhase, 'queued' | 'complete'>): void {
    this.phase = phase
  }

  recordCompletedPhase(phase: IntrospectionPhase, duration: number): void {
    this.add(phase, duration)
  }

  private add(phase: IntrospectionPhase, duration: number): void {
    this.phasesMs[phase] = rounded((this.phasesMs[phase] ?? 0) + duration)
  }

  private report(): void {
    if (process.env.DOMAIN_STUDIO_TIMINGS !== '1') return
    const timing = this.snapshot()
    const phases = Object.entries(timing.phasesMs)
      .map(([phase, duration]) => `${phase}=${duration}ms`)
      .join(' ')
    console.log(
      `    timing ${timing.domainId} result=${timing.result} total=${timing.elapsedMs}ms ${phases}`,
    )
  }
}

export function introspectionTimings(): DomainIntrospectionTiming[] {
  return [...latest.values()]
    .sort((a, b) => a.queuedAt.getTime() - b.queuedAt.getTime())
    .map((timer) => timer.snapshot())
}

export function recordIntrospectionPhase(
  domainId: string,
  phase: IntrospectionPhase,
  durationMs: number,
): void {
  latest.get(domainId)?.recordCompletedPhase(phase, durationMs)
  if (process.env.DOMAIN_STUDIO_TIMINGS === '1') {
    console.log(`    timing ${domainId} ${phase}=${rounded(durationMs)}ms`)
  }
}
