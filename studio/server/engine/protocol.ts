/**
 * The engine protocol: what a host asks of an engine worker, and what the worker tells it back.
 * Every message is plain data, so the protocol holds over any channel that carries JSON.
 *
 * A host asks a worker to analyse one Domain at a time. While it analyses, the worker names each
 * phase it enters, then answers the Domain's bundle, or why it could not build one. A worker
 * analyses one Domain at a time because it evaluates the Domain's code in its own process, from
 * the Domain's directory.
 */
import type { ReadFailure, StudioSchemaBundle } from '../../shared/contracts/schema'
import type { ReadableDependencies } from '../domain/dependencies'
import type { BundledDomain } from '../introspect/bundle'

/** What an analysis goes through, in order: its Schema read, then its sources' overlay. */
export type EnginePhase = 'schema' | 'overlay'

/** Analyse one Domain: read its Schema with `dependencies`, or assemble it with `failure`. */
export interface AnalyseRequest {
  readonly type: 'analyse'
  /** Names the analysis in the worker's answers; unique among those a host has asked. */
  readonly id: number
  readonly domain: BundledDomain
  readonly read: { readonly dependencies: ReadableDependencies } | { readonly failure: ReadFailure }
}

/** What the Domain's code wrote on stdout while the analysis read its Schema, as the host saw it. */
export interface OutputRequest {
  readonly type: 'output'
  readonly id: number
  readonly stdout: string
}

export type EngineRequest = AnalyseRequest | OutputRequest

/**
 * A worker's answers. Each one after `ready` names the analysis it is about.
 *
 * A Domain's code writes on the worker's stdout as it would on an island's, where it comes before
 * the island's answer. So that a worker answers what an island would, it marks its stdout before
 * and after each Schema read (`${mark}:${id}:begin`, `${mark}:${id}:end`), says `read`, and the
 * host answers what came between (`output`). A read the worker begins again, as an island once its
 * shared packages could not answer it, is marked again, and the host answers from the last mark.
 */
export type EngineEvent =
  /** The worker took its first request's place: it can be asked. `mark` begins its marks. */
  | { readonly type: 'ready'; readonly mark: string }
  /** The analysis entered `phase`. */
  | { readonly type: 'phase'; readonly id: number; readonly phase: EnginePhase }
  /** The analysis read its Schema; its stdout is marked. */
  | { readonly type: 'read'; readonly id: number }
  /** The analysis built `bundle`. `rssBytes` is the worker's memory once it is done. */
  | {
      readonly type: 'done'
      readonly id: number
      readonly bundle: StudioSchemaBundle
      readonly rssBytes: number
    }
  /** The analysis threw before it had a bundle: `message` says why. */
  | {
      readonly type: 'failed'
      readonly id: number
      readonly message: string
      readonly rssBytes: number
    }
