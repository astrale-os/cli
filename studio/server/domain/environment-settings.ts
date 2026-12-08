/**
 * What each Environment of a Project sets of the environment its Domain's Runtime declares, as the
 * SDK's deploy check reads it (`checkEnvironment`), before any deploy: names only. The secrets file
 * is read for the names it sets and whether each is empty; no value is kept, returned or logged.
 */

import { checkEnvironment, type EnvironmentData } from '@astrale-os/sdk/environment'
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

import type { EnvironmentNameLink, IntegrationLink } from '../../shared/contracts/schema'
import type { EnvironmentNameState, EnvironmentSettings } from '../../shared/contracts/versions'
import type { EnvironmentSets } from './registry'

/**
 * How the Environment `environment`, which sets `sets`, stands for each of the declared `names`;
 * `integrations` name who uses each in the SDK's words.
 */
export function environmentSettings(args: {
  root: string
  environment: string
  sets: EnvironmentSets | null
  names: readonly EnvironmentNameLink[]
  integrations: readonly IntegrationLink[]
}): EnvironmentSettings {
  const { root, environment, sets, names } = args
  if (sets === null)
    return {
      status: 'unknown',
      reason: 'Its secrets file or vars are not written in a way Studio can read.',
    }
  let secrets: { names: string[]; empty: string[] } = { names: [], empty: [] }
  let exists = false
  if (sets.secretsFile !== undefined) {
    const path = isAbsolute(sets.secretsFile) ? sets.secretsFile : join(root, sets.secretsFile)
    exists = existsSync(path)
    if (exists) {
      try {
        secrets = secretNames(readFileSync(path, 'utf8'))
      } catch {
        return { status: 'unknown', reason: `Studio can’t read ${sets.secretsFile}.` }
      }
    }
  }
  const check = checkEnvironment(environmentData(names, args.integrations), {
    environment,
    ...(sets.secretsFile === undefined ? {} : { secretsFile: { path: sets.secretsFile, exists } }),
    secrets: secrets.names,
    empty: secrets.empty,
    vars: sets.vars,
    bindings: sets.bindings,
  })
  const set = new Set(secrets.names.filter((name) => !secrets.empty.includes(name)))
  const vars = new Set(sets.vars)
  const states: Record<string, { state: EnvironmentNameState; message?: string }> = {}
  for (const declared of names) {
    const refusal = check.refusals.find((finding) => finding.name === declared.name)
    states[declared.name] = refusal
      ? { state: refusal.code as EnvironmentNameState, message: refusal.message }
      : { state: stateOf(declared, declared.kind === 'secret' ? set : vars) }
  }
  return { status: 'read', names: states }
}

/** A name no refusal is about: set where its kind belongs, left to its default, or not set. */
function stateOf(declared: EnvironmentNameLink, where: ReadonlySet<string>): EnvironmentNameState {
  if (where.has(declared.name)) return 'set'
  return declared.default === undefined ? 'unset' : 'default'
}

/** The SDK's environment data of the declared names, its users named as the overlay reads them. */
function environmentData(
  names: readonly EnvironmentNameLink[],
  integrations: readonly IntegrationLink[],
): EnvironmentData {
  return {
    names: Object.fromEntries(
      names.map((declared) => {
        const link = integrations.find((one) => one.key === declared.integration)
        const provider = boundProvider(link)
        return [
          declared.name,
          {
            kind: declared.kind,
            required: declared.required,
            ...(declared.default === undefined ? {} : { default: declared.default }),
            user:
              declared.integration === undefined
                ? { kind: 'domain' as const }
                : {
                    kind: 'provider' as const,
                    integration: {
                      key: declared.integration,
                      id: link?.id ?? declared.integration,
                    },
                    ...(provider ? { provider: { id: provider.id, name: provider.name } } : {}),
                  },
          },
        ]
      }),
    ),
  }
}

/**
 * The Provider an Integration's runtime binds, where the overlay tells it: its one Provider, or of
 * several the one its deployment runs on. None where the runtime picks among several when it
 * deploys.
 */
function boundProvider(link: IntegrationLink | undefined) {
  const providers = link?.providers ?? []
  return providers.length === 1 ? providers[0] : providers.find((provider) => provider.active)
}

/**
 * The names a dotenv secrets file sets, and those it sets to the empty text, as the SDK's parser
 * reads it: `${NAME}` reads an earlier name, single quotes are literal. Only whether a value is
 * empty is looked at; no value leaves this function.
 */
export function secretNames(text: string): { names: string[]; empty: string[] } {
  const blank = new Map<string, boolean>()
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const match = /^(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(line)
    if (!match) continue
    const [, name = '', written = ''] = match
    const literal = isQuoted(written.trim(), "'")
    const unquoted =
      literal || isQuoted(written.trim(), '"') ? written.trim().slice(1, -1) : written.trim()
    // an earlier name a reference reads counts only by whether it is empty
    const rest = literal
      ? unquoted
      : unquoted.replace(/\$\{(\w+)\}/g, (_, read: string) =>
          blank.get(read) === false ? '·' : '',
        )
    blank.set(name, rest === '')
  }
  const names = [...blank.keys()].sort()
  return { names, empty: names.filter((name) => blank.get(name) === true) }
}

const isQuoted = (value: string, quote: string) =>
  value.length >= 2 && value.startsWith(quote) && value.endsWith(quote)
