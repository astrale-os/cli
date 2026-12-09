/**
 * The engine pool: long-lived engine workers (`./worker`) that analyse Domains for the server, so
 * that reading a Domain neither starts a process of its own nor holds the server's thread.
 *
 * - It starts a worker only when an analysis waits and none is free, up to its size: a pool
 *   nobody asks starts none. A worker that waits `idleMs` with nothing to do stops.
 * - A pool that runs no worker starts one, and the others once that one has answered its first
 *   Domain. Workers warming up together slow each other, and the first Domain, the one the person
 *   sees first, would wait on all of them. A first Domain whose read hangs holds the others back
 *   no longer than `aloneMs`.
 * - A worker analyses one Domain at a time. After `analysesPerWorker` analyses, or once it holds
 *   more than `rssBytes`, it stops and the next analysis starts another: what the Domains' code
 *   leaves behind in a worker does not pile up.
 * - A Schema read runs within `timeoutMs`, as an island's whole process does. Past it the worker
 *   is put down, with its process group, and the Domain is assembled by another worker with the
 *   failure an island cut short gives. A worker that dies while it reads is read the same way as
 *   an island that answered nothing, from what it wrote on stderr.
 * - What a Domain's code writes on a worker's stdout while its Schema is read is handed back to
 *   the worker (`output`), which reads it before its answer, as the server reads an island's.
 * - Each worker is held as the Studio holds its children (`holdChild`): a stopping Studio puts
 *   them down, and a worker whose server is gone stops when its channel closes.
 */
import type { ChildProcess } from 'node:child_process'

import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ReadFailure, StudioSchemaBundle } from '../../shared/contracts/schema'
import type { BundledDomain, ReadPlan } from '../introspect/bundle'
import type { AnalyseRequest, EngineEvent, EnginePhase } from './protocol'

import { signalId } from '../groups'
import { islandAnswer, unanswered } from '../introspect/runtime'
import { holdChild } from '../process'

export interface EnginePoolOptions {
  /** The command that starts one worker. */
  readonly command: readonly string[]
  /** How many workers may run at once. */
  readonly size: number
  readonly analysesPerWorker?: number
  readonly rssBytes?: number
  readonly idleMs?: number
  /** How long a pool's first worker reads its first Domain alone before the others start anyway. */
  readonly aloneMs?: number
}

export interface AnalyseOptions {
  /** How long the Domain's Schema read may run. */
  readonly timeoutMs: number
  /** Hears each phase the analysis enters. */
  readonly onPhase?: (phase: EnginePhase) => void
}

interface Analysis {
  readonly request: AnalyseRequest
  readonly options: AnalyseOptions
  readonly resolve: (bundle: StudioSchemaBundle) => void
  readonly reject: (error: Error) => void
  /** Started on a worker that stopped before it took the analysis on. */
  retried: boolean
}

interface Worker {
  readonly child: ChildProcess
  ready: boolean
  /** What begins its stdout's marks (`./protocol`). */
  mark?: string
  /** Its stdout, since what was handed back last. */
  stdout: string
  /** The analysis whose Schema read waits for what was written on stdout meanwhile. */
  reading: number | null
  analysis: Analysis | null
  phase: EnginePhase | null
  analyses: number
  stopping: boolean
  /** What it wrote on stderr since its analysis started, for a read that answered nothing. */
  stderr: string
  deadline?: ReturnType<typeof setTimeout>
  idle?: ReturnType<typeof setTimeout>
}

const grouped = process.platform !== 'win32'
const STDERR_KEPT = 64 * 1024

export class EnginePool {
  private readonly command: readonly string[]
  readonly size: number
  private readonly analysesPerWorker: number
  private readonly rssBytes: number
  private readonly idleMs: number
  private readonly aloneMs: number
  private readonly waiting: Analysis[] = []
  private readonly workers = new Set<Worker>()
  private nextId = 1
  private home: string | undefined
  /** Workers that stopped before they were ready, in a row: past a few, the pool cannot start. */
  private failedStarts = 0
  private stopped = false
  /** Whether it may run all its workers: its first has answered, or has read alone long enough. */
  private wide = false
  /** Widens the pool when its first worker has read alone for `aloneMs`. */
  private alone?: ReturnType<typeof setTimeout>

  constructor(options: EnginePoolOptions) {
    if (!Number.isInteger(options.size) || options.size < 1) {
      throw new Error('an engine pool runs at least one worker')
    }
    this.command = options.command
    this.size = options.size
    this.analysesPerWorker = options.analysesPerWorker ?? 64
    this.rssBytes = options.rssBytes ?? 1024 * 1024 * 1024
    this.idleMs = options.idleMs ?? 30_000
    this.aloneMs = options.aloneMs ?? 5_000
  }

  /** The workers running now. */
  get running(): number {
    return this.workers.size
  }

  /** Analyse one Domain: read its Schema as `plan` says, then assemble its bundle. */
  analyse(
    domain: BundledDomain,
    plan: ReadPlan,
    options: AnalyseOptions,
  ): Promise<StudioSchemaBundle> {
    if (this.stopped) return Promise.reject(new Error('the engine has stopped'))
    return new Promise((resolve, reject) => {
      const request: AnalyseRequest = {
        type: 'analyse',
        id: this.nextId++,
        domain: {
          id: domain.id,
          root: domain.root,
          schemaIndex: domain.schemaIndex,
          schemaDir: domain.schemaDir,
          schemaDirName: domain.schemaDirName,
        },
        read: plan,
      }
      this.waiting.push({ request, options, resolve, reject, retried: false })
      this.dispatch()
    })
  }

  /** Stop every worker; what still waits is refused. */
  stop(): void {
    this.stopped = true
    this.narrow()
    for (const analysis of this.waiting.splice(0))
      analysis.reject(new Error('the engine has stopped'))
    for (const worker of this.workers) this.putDown(worker)
    if (this.home !== undefined) rmSync(this.home, { recursive: true, force: true })
    this.home = undefined
  }

  private dispatch(): void {
    for (const worker of this.workers) {
      if (this.waiting.length === 0) return
      if (worker.ready && !worker.stopping && worker.analysis === null) this.give(worker)
    }
    const starting = [...this.workers].filter((worker) => !worker.ready).length
    const room = this.wide ? this.size : 1
    let wanted = Math.min(this.waiting.length - starting, room - this.workers.size)
    for (; wanted > 0; wanted -= 1) this.start()
  }

  /** The pool may run all its workers. */
  private widen(): void {
    clearTimeout(this.alone)
    this.alone = undefined
    this.wide = true
  }

  /** The pool runs no worker: the next starts alone. */
  private narrow(): void {
    clearTimeout(this.alone)
    this.alone = undefined
    this.wide = false
  }

  private give(worker: Worker): void {
    const analysis = this.waiting.shift()
    if (!analysis) return
    if (!this.wide && this.alone === undefined) {
      this.alone = setTimeout(() => {
        this.widen()
        this.dispatch()
      }, this.aloneMs)
      this.alone.unref?.()
    }
    clearTimeout(worker.idle)
    worker.analysis = analysis
    worker.phase = null
    worker.stderr = ''
    worker.stdout = ''
    worker.reading = null
    try {
      worker.child.send(analysis.request)
    } catch {
      // its channel closed under it: the worker is stopping, and its exit gives the analysis back
    }
  }

  private start(): void {
    this.home ??= mkdtempSync(join(tmpdir(), 'astrale-studio-engine-'))
    const [executable, ...args] = this.command
    const child = spawn(executable!, args, {
      cwd: this.home,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      detached: grouped,
    })
    const worker: Worker = {
      child,
      ready: false,
      analysis: null,
      phase: null,
      analyses: 0,
      stopping: false,
      stderr: '',
      stdout: '',
      reading: null,
    }
    this.workers.add(worker)
    holdChild(child)
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (text: string) => {
      // between analyses, it is what a Domain's code left running wrote: no read's
      if (worker.analysis === null) return
      worker.stdout += text
      this.handBack(worker)
    })
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (text: string) => {
      worker.stderr = (worker.stderr + text).slice(-STDERR_KEPT)
    })
    child.on('message', (event: EngineEvent) => this.heard(worker, event))
    child.once('error', (error) => this.gone(worker, error))
    child.once('exit', (code, signal) =>
      this.gone(worker, new Error(`the engine worker stopped (${signal ?? `exit ${code}`})`)),
    )
  }

  private heard(worker: Worker, event: EngineEvent): void {
    if (event.type === 'ready') {
      worker.ready = true
      worker.mark = event.mark
      this.failedStarts = 0
      this.idleFrom(worker)
      this.dispatch()
      return
    }
    const analysis = worker.analysis
    if (analysis === null || event.id !== analysis.request.id) return
    if (event.type === 'read') {
      worker.reading = event.id
      this.handBack(worker)
      return
    }
    if (event.type === 'phase') {
      worker.phase = event.phase
      clearTimeout(worker.deadline)
      if (event.phase === 'schema') {
        worker.deadline = setTimeout(() => this.outOfTime(worker), analysis.options.timeoutMs)
      }
      analysis.options.onPhase?.(event.phase)
      return
    }
    clearTimeout(worker.deadline)
    worker.analysis = null
    worker.phase = null
    worker.stdout = ''
    worker.analyses += 1
    this.widen()
    if (event.type === 'done') analysis.resolve(event.bundle)
    else analysis.reject(new Error(event.message))
    if (worker.analyses >= this.analysesPerWorker || event.rssBytes > this.rssBytes) {
      this.putDown(worker)
    } else {
      this.idleFrom(worker)
    }
    this.dispatch()
  }

  /** Hand the worker what was written on its stdout between its read's marks, once both came. */
  private handBack(worker: Worker): void {
    const id = worker.reading
    if (id === null || worker.mark === undefined) return
    const begin = `${worker.mark}:${id}:begin`
    const to = worker.stdout.indexOf(`${worker.mark}:${id}:end`)
    // a read the worker began again is answered from its last beginning
    const from = to < 0 ? -1 : worker.stdout.lastIndexOf(begin, to)
    if (from < 0) return
    const stdout = worker.stdout.slice(from + begin.length, to)
    worker.stdout = ''
    worker.reading = null
    try {
      worker.child.send({ type: 'output', id, stdout })
    } catch {
      // its channel closed under it: its exit answers the analysis
    }
  }

  /** The Schema read ran past its deadline: an island would have been cut short, and so is this. */
  private outOfTime(worker: Worker): void {
    const analysis = worker.analysis
    if (analysis === null || worker.phase !== 'schema') return
    worker.analysis = null
    this.putDown(worker)
    const late = new Error(`the extractor did not answer within ${analysis.options.timeoutMs}ms`)
    this.assembleWithout(analysis, unanswered(late).failure)
  }

  /** The worker stopped: what it was doing is answered, or given to another worker. */
  private gone(worker: Worker, error: Error): void {
    if (!this.workers.delete(worker)) return
    if (this.workers.size === 0) this.narrow()
    clearTimeout(worker.deadline)
    clearTimeout(worker.idle)
    const analysis = worker.analysis
    worker.analysis = null
    if (!worker.ready && !worker.stopping) this.failedStarts += 1
    if (analysis !== null) {
      if (worker.phase === 'schema' && 'dependencies' in analysis.request.read) {
        // it died reading the Domain's code, as an island that answered nothing
        const read = islandAnswer(
          { stdout: '', stderr: worker.stderr },
          analysis.request.read.dependencies,
        )
        this.assembleWithout(analysis, read.ok ? unanswered(error).failure : read.failure)
      } else if (worker.phase === null && !analysis.retried) {
        analysis.retried = true
        this.waiting.unshift(analysis)
      } else {
        analysis.reject(new Error(`${error.message}${tail(worker.stderr)}`))
      }
    }
    if (this.failedStarts >= 3 && this.workers.size === 0) {
      const cause = `the engine could not start a worker: ${error.message}${tail(worker.stderr)}`
      for (const waiting of this.waiting.splice(0)) waiting.reject(new Error(cause))
      this.failedStarts = 0
    }
    if (!this.stopped) this.dispatch()
  }

  /** Assemble the Domain on another worker, with the failure its read ended in. */
  private assembleWithout(analysis: Analysis, failure: ReadFailure): void {
    this.waiting.unshift({ ...analysis, request: { ...analysis.request, read: { failure } } })
    if (!this.stopped) this.dispatch()
  }

  private idleFrom(worker: Worker): void {
    clearTimeout(worker.idle)
    worker.idle = setTimeout(() => {
      if (worker.analysis === null) this.putDown(worker)
    }, this.idleMs)
    worker.idle.unref?.()
  }

  private putDown(worker: Worker): void {
    if (worker.stopping) return
    worker.stopping = true
    clearTimeout(worker.idle)
    clearTimeout(worker.deadline)
    const pid = worker.child.pid
    if (grouped && pid !== undefined) signalId(pid, 'SIGKILL')
    else worker.child.kill('SIGKILL')
  }
}

function tail(stderr: string): string {
  const text = stderr.trim()
  return text ? `\n${text.slice(-2000)}` : ''
}
