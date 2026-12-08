/**
 * "Keep up to date", per Project: on unless the person turned it off. Kept on this machine with
 * the Project's other Studio state (`repositories.json` in its folder under the Studio's home),
 * never in a repository. The file is read whole or not at all (state-file.ts); one this Studio
 * cannot read keeps the Project up to date, and no save goes over it.
 */
import { asJsonRecord, refused, type Decoded } from '../../../shared/json'
import { workspaceStateRoot } from '../../state/home'
import { changeStateFile, readStateFile, type StateFile } from '../../state/state-file'

interface RepositoriesPreference {
  readonly keepUpToDate: boolean
}

function preferenceOf(value: unknown): Decoded<RepositoriesPreference> {
  const record = asJsonRecord(value)
  if (!record) return refused('it holds no object')
  const { keepUpToDate } = record
  if (keepUpToDate !== undefined && typeof keepUpToDate !== 'boolean')
    return refused('its keepUpToDate is not true or false')
  return { value: { keepUpToDate: keepUpToDate !== false } }
}

const PREFERENCE: StateFile<RepositoriesPreference> = {
  name: 'repositories.json',
  decode: preferenceOf,
  shape: { record: { keepUpToDate: null } },
  empty: () => ({ keepUpToDate: true }),
}

/** Whether the Studio keeps the Project at `root` up to date by itself. */
export function keepsUpToDate(root: string): boolean {
  const read = readStateFile(workspaceStateRoot(root), PREFERENCE)
  return read.status !== 'ok' || read.value.keepUpToDate
}

/** Saves the choice; `UnreadableState` when the file is not read whole. Answers it. */
export function keepUpToDate(root: string, keep: boolean): boolean {
  return changeStateFile(workspaceStateRoot(root), PREFERENCE, () => ({ keepUpToDate: keep }))
    .keepUpToDate
}
