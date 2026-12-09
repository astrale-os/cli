/**
 * The pace of an index: how far it is (`done` of `total`), and how long the rest should take.
 *
 * The estimate carries the pace the Domains have landed at lately over the Domains left, and is
 * given only once that pace holds:
 * - It leaves out the first `width` landings, one per reader the engine runs at once: each reader
 *   lands its first Domain as it warms up, and a Domain read from its cache lands at once.
 * - It measures the pace over whole rounds of `width` landings, since the readers land in bursts,
 *   a Domain each, then none until the next round.
 * - It gives the estimate once `PACE.agreeing` estimates in a row name the same finish,
 *   within `PACE.tolerance` of the time left (and a second at least).
 * - It holds until the finish it named, or until the next Domain is late: two rounds at the pace
 *   measured, and a second at least, past the last landing. Then it gives none until a new one
 *   holds. `holdsUntil` says when, so whoever shows the estimate can stop showing it then.
 */
import type { IndexProgress } from '../../shared/contracts/launch'

export interface PaceTuning {
  /** how many estimates in a row must name the same finish before one is given */
  agreeing: number
  /** how far apart, as a share of the time left, the estimates that agree may name the finish */
  tolerance: number
  /** the least the agreeing estimates may differ by, however little time is left */
  leastToleranceMs: number
  /** the fewest intervals between landings the pace is measured over, in whole rounds */
  leastIntervals: number
  /** how many rounds at the pace measured the next landing may take before the estimate lapses */
  patienceRounds: number
}

export const PACE: PaceTuning = {
  agreeing: 3,
  tolerance: 0.15,
  leastToleranceMs: 1_000,
  leastIntervals: 2,
  patienceRounds: 2,
}

export class IndexPace {
  private readonly landings: number[] = []
  /** The finish each estimate named since the last one that disagreed, latest last. */
  private finishes: number[] = []
  /** The finish given, when one holds. */
  private finish: number | undefined
  /** When the estimate given lapses, unless a Domain lands first. */
  private lapses = Number.NEGATIVE_INFINITY

  constructor(
    readonly total: number,
    /** how many Domains the engine reads at once */
    private readonly width: number,
    private readonly tuning: PaceTuning = PACE,
  ) {}

  /** A Domain landed (read, from its cache or not, or failed) at `now`: the progress then. */
  landed(now: number): IndexProgress {
    this.landings.push(now)
    this.finish = this.estimate(now)
    return this.at(now)
  }

  /** The progress at `now`. */
  at(now: number): IndexProgress {
    const done = Math.min(this.landings.length, this.total)
    const progress = { done, total: this.total }
    if (this.finish === undefined || now >= this.holdsUntil() || done >= this.total) return progress
    return { ...progress, remainingMs: Math.round(this.finish - now) }
  }

  /** When the estimate given stops holding, unless a Domain lands first; none when none is given. */
  holdsUntil(): number {
    return this.finish === undefined ? Number.NEGATIVE_INFINITY : Math.min(this.finish, this.lapses)
  }

  private estimate(now: number): number | undefined {
    const left = this.total - this.landings.length
    const round = Math.max(1, this.width)
    // in the last round every Domain left is already being read: the pace says nothing of when
    if (left < round || left <= 0) return undefined
    // whole rounds since the readers warmed up, as many as make the fewest intervals measured
    const intervals = round * Math.ceil(this.tuning.leastIntervals / round)
    const last = this.landings.length - 1
    const first = last - intervals
    if (first < round - 1) return undefined
    const span = this.landings[last]! - this.landings[first]!
    if (span <= 0) return undefined
    const perLanding = span / intervals
    this.lapses =
      now + Math.max(this.tuning.leastToleranceMs, this.tuning.patienceRounds * round * perLanding)
    const finish = now + left * perLanding
    const tolerance = Math.max(this.tuning.leastToleranceMs, this.tuning.tolerance * (finish - now))
    // an estimate that disagrees with the ones before it starts the count again
    if (this.finishes.some((named) => Math.abs(named - finish) > tolerance)) this.finishes = []
    this.finishes.push(finish)
    if (this.finishes.length > this.tuning.agreeing) this.finishes.shift()
    return this.finishes.length >= this.tuning.agreeing ? finish : undefined
  }
}
