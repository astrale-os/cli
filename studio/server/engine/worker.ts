/**
 * An engine worker: a long-lived process that analyses the Domains its host asks for, one at a
 * time, and answers over its IPC channel (`./protocol`). The CLI starts it as `__studio-engine`;
 * a Studio run from its sources starts this file with Bun.
 *
 * It reads a Schema as an island does (`../introspect/schema-read`), in this process: the same
 * build, evaluation and admission, then the same reading of the answer (`islandAnswer`), what the
 * Domain's code wrote on stdout first, as on an island's stdout. Only the process differs, and it
 * is started once, not once per Domain, and its reads share the installed packages they import
 * (`../introspect/shared-packages`), evaluated once rather than once per Domain. Like an island it
 * starts outside any Domain, since a compiled Bun resolves a nested build's packages from where it
 * started, and it returns there after each read.
 *
 * Errors a Domain's code leaves behind, a rejection nobody awaited, are written to stderr and do
 * not stop the worker.
 */
import { randomUUID } from 'node:crypto'

import type { RuntimeExtractResult } from '../introspect/runtime'
import type { AnalyseRequest, EngineEvent, EngineRequest } from './protocol'

import { errorMessage } from '../../shared/error-message'
import { assembleBundle } from '../introspect/bundle'
import { islandFailure } from '../introspect/island'
import { islandAnswer, schemaRead } from '../introspect/runtime'
import { schemaAnswer } from '../introspect/schema-read'
import { SharedPackages } from '../introspect/shared-packages'

const home = process.cwd()
const shared = new SharedPackages()
const mark = `\u0000astrale-engine-${randomUUID()}`
// the stdout this worker writes its marks on, whatever a Domain's code does to it
const writeStdout = process.stdout.write.bind(process.stdout)

function send(event: EngineEvent): void {
  process.send?.(event)
}

/** Write `text` on stdout, after whatever was written there before it. */
function written(text: string): Promise<void> {
  return new Promise((resolve) => writeStdout(text, () => resolve()))
}

/** What the host saw on stdout between an analysis's marks, by analysis. */
const outputs = new Map<number, (stdout: string) => void>()

function outputOf(id: number): Promise<string> {
  return new Promise((resolve) => {
    outputs.set(id, resolve)
    send({ type: 'read', id })
  })
}

/** The Domain's Schema, read here as an island would read it, or the failure it was given. */
async function readSchema(request: AnalyseRequest): Promise<RuntimeExtractResult> {
  if ('failure' in request.read) return { ok: false, failure: request.read.failure }
  const { dependencies } = request.read
  send({ type: 'phase', id: request.id, phase: 'schema' })
  const begin = `${mark}:${request.id}:begin`
  await written(begin)
  let answer: string
  try {
    answer = JSON.stringify(
      await schemaAnswer(
        {
          kernel: false,
          schemaPath: request.domain.schemaIndex,
          projectRoot: dependencies.domainRoot,
        },
        // a read begun again is marked again: the host answers what came after the last mark
        { packages: shared, again: () => written(begin) },
      ),
    )
  } catch (cause) {
    answer = JSON.stringify(islandFailure(cause))
  } finally {
    process.chdir(home)
  }
  await written(`${mark}:${request.id}:end`)
  const stdout = (await outputOf(request.id)) + answer
  return schemaRead(islandAnswer({ stdout, stderr: '' }, dependencies))
}

async function analyse(request: AnalyseRequest): Promise<void> {
  try {
    const read = await readSchema(request)
    send({ type: 'phase', id: request.id, phase: 'overlay' })
    const bundle = assembleBundle(request.domain, read)
    send({ type: 'done', id: request.id, bundle, rssBytes: process.memoryUsage().rss })
  } catch (error) {
    send({
      type: 'failed',
      id: request.id,
      message: errorMessage(error),
      rssBytes: process.memoryUsage().rss,
    })
  }
}

const waiting: AnalyseRequest[] = []
let draining = false

async function drain(): Promise<void> {
  if (draining) return
  draining = true
  try {
    for (let request = waiting.shift(); request; request = waiting.shift()) await analyse(request)
  } finally {
    draining = false
  }
}

process.on('message', (request: EngineRequest) => {
  if (request?.type === 'output') {
    outputs.get(request.id)?.(request.stdout)
    outputs.delete(request.id)
    return
  }
  if (request?.type !== 'analyse') return
  waiting.push(request)
  void drain()
})
// what a Domain's code left running must not take the next Domain's analysis down
process.on('unhandledRejection', (reason) => {
  process.stderr.write(`engine worker: unhandled rejection: ${errorMessage(reason)}\n`)
})
process.on('uncaughtException', (error) => {
  process.stderr.write(`engine worker: uncaught exception: ${errorMessage(error)}\n`)
})
// its host is gone: nobody will ask again
process.on('disconnect', () => process.exit(0))

send({ type: 'ready', mark })
