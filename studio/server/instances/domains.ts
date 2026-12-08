import type { InstanceDomain, InstanceDomains } from '../../shared/contracts/project'

import { asJsonRecord, decodeEach } from '../../shared/json'
import { runStudioCliJson } from '../cli'
import { operandProblem } from '../process'

/** How long one listing of an instance's Domains may take. */
const LIST_TIMEOUT_MS = 30_000

/** The Domains installed on one instance, read through `astrale domain list -i <name>`. */
export async function listInstanceDomains(name: string): Promise<InstanceDomains> {
  const problem = operandProblem(name, 'the instance name')
  if (problem) return { ok: false, domains: [], error: problem }
  const result = await runStudioCliJson(['domain', 'list', '--instance', name], decodeInstalled, {
    timeoutMs: LIST_TIMEOUT_MS,
  })
  if (result.ok && result.data)
    return { ok: true, domains: result.data.domains, partial: result.data.partial }
  return { ok: false, domains: [], error: result.detail || 'Could not read the installed Domains' }
}

/**
 * The listing `astrale domain list --json` prints. It is partial unless it says otherwise: a
 * Domain it does not name is unknown on the instance, never not installed.
 */
export function decodeInstalled(
  value: unknown,
): { domains: InstanceDomain[]; partial: boolean } | undefined {
  const list = asJsonRecord(value)
  if (list?.format !== 'astrale.installed-list') return undefined
  const domains = decodeEach(list.domains, (item) => {
    const domain = asJsonRecord(item)
    if (typeof domain?.origin !== 'string' || typeof domain.name !== 'string') return undefined
    return {
      origin: domain.origin,
      name: domain.name,
      ...(typeof domain.version === 'string' ? { version: domain.version } : {}),
      ...(typeof domain.revision === 'string' ? { revision: domain.revision } : {}),
      ...(typeof domain.url === 'string' ? { url: domain.url } : {}),
      ...(typeof domain.available === 'string' ? { available: domain.available } : {}),
    }
  })
  return domains === undefined ? undefined : { domains, partial: list.partial !== false }
}
