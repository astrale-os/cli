/**
 * Handoff service that turns live domain state into the "what changed
 * + what to read" material the live agent runner depends on. It keeps one
 * definition of the change text and the auto-context refresh.
 */
import type { DomainHandle } from '../domain/registry'

import { getBundle } from '../introspect/cache'
import {
  type ChangeSet,
  computeChanges,
  currentSchemaOf,
  hashAnatomyFiles,
  seedBaseline,
} from '../state/baseline'
import { briefedComments } from '../state/comments'
import { materializeAuto } from '../state/context'
import { gitDiff } from '../workspace/git'

/**
 * Current changes vs the review baseline (schema IR diff + anatomy file diff). A Domain whose
 * boot extraction failed has no baseline yet; its first bundle with a Schema seeds it here.
 */
async function changeSet(handle: DomainHandle): Promise<ChangeSet> {
  const bundle = await getBundle(handle.id)
  seedBaseline(handle, bundle)
  const files = hashAnatomyFiles(handle.root, handle.schemaDirName, handle.domainFile)
  const diff = await gitDiff(handle.root, handle.schemaDirName)
  return computeChanges(handle.root, currentSchemaOf(bundle), files, diff)
}

/** That the Schema cannot be read, and why. */
const unreadText = (schema: { reason: string }): string =>
  `The Schema cannot be read, so nothing is compared: ${schema.reason}`

/**
 * A human-readable "current changes" blob for the handoff payload: that the Schema cannot be read
 * and why, the Git diff (or else each Schema change), and each anatomy file changed.
 */
export function changeText(cs: ChangeSet): string {
  const notice =
    'Indicative source/structure diff only; the Kernel Runtime has not assessed installation or data migration.'
  const lines: string[] = []
  if (cs.schema.state === 'unread') lines.push(unreadText(cs.schema))
  const diff = cs.gitDiff?.trim()
  if (diff) lines.push(diff)
  else if (cs.schema.state === 'changed')
    for (const c of cs.schema.changes)
      lines.push(`~ ${c.kind} ${c.target}${c.detail ? ` (${c.detail})` : ''}`)
  for (const f of cs.fileChanges) lines.push(`~ ${f.status} ${f.file}`)
  return lines.length > 0 ? `${notice}\n${lines.join('\n')}` : ''
}

/** The "Schema changes" digest: what changed, that nothing did, or that the Schema cannot be read and why. */
export function schemaChangeDigest(cs: ChangeSet): string {
  switch (cs.schema.state) {
    case 'unchanged':
      return 'no schema changes since baseline'
    case 'unread':
      return unreadText(cs.schema)
    case 'changed':
      return `Indicative only; Runtime compatibility was not assessed.\n${cs.schema.changes
        .map((c) => `STRUCTURAL ${c.kind} ${c.target}`)
        .join('\n')}`
  }
}

/** Refresh the on-disk context/auto digests so an external agent can read them. */
export async function refreshAuto(handle: DomainHandle): Promise<void> {
  const cs = await changeSet(handle)
  const store = briefedComments(handle.root)
  const open = store.comments.filter((c) => c.status === 'open')
  const commentsDigest = open
    .map(
      (c, i) =>
        `${i + 1}. [${c.kind} ${c.id}] ${c.anchorRefs[0]?.ref ?? ''} — ${c.thread.at(-1)?.text ?? ''}`,
    )
    .join('\n')
  materializeAuto(handle.root, {
    changes: changeText(cs) || 'no tracked changes',
    schemaChange: schemaChangeDigest(cs),
    comments: store.unreadable ?? (commentsDigest || 'no open comments'),
  })
}
