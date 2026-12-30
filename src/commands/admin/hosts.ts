import { Path } from '@astrale-os/sdk/graph/path'
import chalk from 'chalk'

import type { AdminGraphQueryApi, NodeListDocument } from '../../admin/graph'
import type { KernelCommandOpts } from '../../connection'
import type { CommandDefinition } from '../../program/index'

import { runKernelCommand } from '../../connection'
import { ADMIN_TARGET_OPTIONS, type AdminTargetCommandOpts } from '../../lib/admin/target'
import { presentList } from '../../lib/terminal/output'

const HOST = 'admin.astrale.ai:class.Host'
const HOSTS = {
  query: 'astrale.query/7',
  list: {
    nodes: [HOST],
    select: 'value',
    with: [
      {
        name: 'release',
        via: ['admin.astrale.ai:class.host_runs_release'],
        direction: 'outgoing',
        mode: 'optional',
        select: 'value',
        limit: 2,
      },
    ],
  },
} as unknown as NodeListDocument

/** The Hosts the caller may read, by name, each with the release it runs. */
export async function readHosts(
  graph: AdminGraphQueryApi,
): Promise<{ id: string; name: string; state: string; release?: string }[]> {
  const { list, facts } = await graph.query(HOSTS, { paging: { sizes: [{ at: [], size: 256 }] } })
  if (!list.complete) throw new TypeError('Admin Host inventory exceeds its bound.')
  const values = new Map(facts.map((entry) => [entry.fact, entry.values as Record<string, string>]))
  return list.items
    .map(({ fact, branches }) => {
      const host = values.get(fact)!
      const [running] = (branches.release as typeof list).items
      return {
        id: Path.id(fact as never).raw,
        name:
          host[`${HOST}.property.label`] ?? host['kernel.astrale.ai:class.Named.property.name']!,
        state: host[`${HOST}.property.state`]!,
        release:
          running && values.get(running.fact)!['admin.astrale.ai:class.Release.property.version'],
      }
    })
    .filter(({ state }) => state !== 'destroyed')
    .sort((left, right) => left.name.localeCompare(right.name))
}

export default {
  name: 'hosts',
  description: 'List the Hosts with the release each one runs',
  options: ADMIN_TARGET_OPTIONS,
  action: (opts: KernelCommandOpts & AdminTargetCommandOpts) =>
    runKernelCommand({
      opts,
      label: 'Hosts',
      admin: opts,
      reads: true,
      fn: ({ graph }) => readHosts(graph),
      format: (hosts) =>
        presentList(hosts, opts, (items) => ({
          columns: [
            { key: 'name', header: 'HOST', color: chalk.bold },
            { key: 'state', header: 'STATE' },
            { key: 'release', header: 'RELEASE', color: chalk.dim },
          ],
          rows: items.map(({ name, state, release = '' }) => ({ name, state, release })),
        })),
    }),
} satisfies CommandDefinition
