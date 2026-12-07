/**
 * The Project's git repositories, as the Studio keeps them current with their default branch.
 *
 * Each one always says the branch it is on and how it stands against its remote's default branch
 * (`RepositoryState`): current, behind by a count, diverged, with local changes, or offline. Most
 * of keeping it current is the Studio's: it fetches in the background and fast-forwards what a
 * fast-forward brings current. A repository needs the person (`RepositoryNeed`) only when keeping
 * it current takes them: its own changes stand in the way, its branch went two ways, it is on
 * another branch while the default one moved, it cannot be fetched for a long time, or it is behind
 * while "Keep up to date" is off. Where a merge would bring it current, the agent can make it
 * (`RepositoryResolution`); the person may also switch its branch, on a clean tree.
 */

/** How a repository stands against its remote's default branch. */
export type RepositoryState = 'current' | 'behind' | 'diverged' | 'local-changes' | 'offline'

/** States, worst first: the Project's label says its worst one. */
export const REPOSITORY_STATES: readonly RepositoryState[] = [
  'diverged',
  'local-changes',
  'behind',
  'offline',
  'current',
]

/** What a repository needs of the person to be current. */
export type RepositoryNeed = 'behind' | 'local-changes' | 'diverged' | 'other-branch' | 'offline'

/** What the agent made of bringing a repository current (Resolve with agent). */
export interface RepositoryResolution {
  /** `running` while its turn runs; `resolved` once the branch holds the default one; else not */
  readonly status: 'running' | 'resolved' | 'unresolved'
  /** the chat the agent works in */
  readonly chatId: string
  /** with `resolved`: how many files the merge changed on the branch, and the first of them */
  readonly fileCount?: number
  readonly files?: readonly string[]
  /** with `resolved`: the Domain's checks, as the agent said they ended */
  readonly checks?: RepositoryChecks
  /** with `resolved`: whether the branch's own remote branch holds it already */
  readonly pushed?: boolean
}

/** How the Domain's checks ended, as the agent said. */
export type RepositoryChecks = 'passed' | 'failed' | 'not-run'

/** One repository of the Project. */
export interface RepositoryStanding {
  /** its folder, from the Project's; the Project folder's own name when it is the Project's own */
  readonly name: string
  /** the branch it is on; none on a detached `HEAD`, or before it was first read */
  readonly branch?: string
  /** how it stands against its remote's default branch; none with no remote to stand against */
  readonly state?: RepositoryState
  /** commits the default branch has that it has not, when some */
  readonly behind?: number
  /** commits it has that the default branch has not, when some */
  readonly ahead?: number
  /** what it needs of the person; none when it is current or kept current */
  readonly need?: RepositoryNeed
  /** whether a merge would bring it current, which the agent can make: Resolve with agent */
  readonly resolvable?: boolean
  /** the agent's work on it, running or as it last ended; none since `HEAD` moved */
  readonly resolution?: RepositoryResolution
}

/** What `GET /api/project/repositories` answers. */
export interface ProjectRepositories {
  /** whether the Studio fast-forwards each repository on its default branch by itself */
  readonly keepUpToDate: boolean
  /** every repository of the Project */
  readonly repositories: readonly RepositoryStanding[]
}

/** What `GET /api/project/repositories/branches?repository=<name>` answers. */
export interface RepositoryBranches {
  /** the branch it is on; none on a detached `HEAD` */
  readonly current?: string
  /** its own branches, the most recently committed first */
  readonly local: readonly string[]
  /** its remote's branches it has none of its own for, the most recently committed first */
  readonly remote: readonly string[]
  /** why no switch runs now; none when one may */
  readonly blocked?: RepositoryRefusal
}

/** Why a switch, or Resolve with agent, does not run. */
export type RepositoryRefusal =
  | 'local-changes'
  | 'detached'
  | 'current'
  | 'unknown-branch'
  | 'refused'
  | 'agent-turn'
  | 'publish'
  | 'opening'
  | 'install'
  | 'busy'
  | 'unknown-repository'

/** The word a refusal is said in: the reason, never a sentence. */
export const REFUSAL_WORDS: Record<RepositoryRefusal, string> = {
  'local-changes': 'Local changes',
  detached: 'Detached',
  current: 'Up to date',
  'unknown-branch': 'Gone',
  refused: 'Refused',
  'agent-turn': 'Agent working',
  publish: 'Publishing',
  opening: 'Opening',
  install: 'Installing',
  busy: 'Busy',
  'unknown-repository': 'Gone',
}

/** What the Project's header says: its worst repository's branch and state. */
export interface RepositoryLabel {
  /** the repository it speaks of: the one in the worst state */
  readonly repository: RepositoryStanding
  /** whether the agent is bringing one of them current now */
  readonly resolving: boolean
  /** whether one of them is brought current by a fast-forward: what Update does */
  readonly updatable: boolean
}

const rank = (standing: RepositoryStanding): number =>
  standing.state === undefined
    ? REPOSITORY_STATES.length
    : REPOSITORY_STATES.indexOf(standing.state)

/** The repositories, worst first: by state, then the ones needing the person, then by name. */
export function worstFirst(repositories: readonly RepositoryStanding[]): RepositoryStanding[] {
  return repositories.toSorted(
    (a, b) =>
      rank(a) - rank(b) ||
      Number(b.need !== undefined) - Number(a.need !== undefined) ||
      a.name.localeCompare(b.name),
  )
}

/** The label the Project shows, or none when it holds no repository. */
export function repositoryLabel(
  repositories: readonly RepositoryStanding[],
): RepositoryLabel | undefined {
  const [worst] = worstFirst(repositories)
  if (!worst) return undefined
  return {
    repository: worst,
    resolving: repositories.some((one) => one.resolution?.status === 'running'),
    updatable: repositories.some((one) => one.need === 'behind'),
  }
}

/** The word a state is said in, where a glyph does not say it. */
export function stateWord(state: RepositoryState | undefined): string | undefined {
  switch (state) {
    case 'diverged':
      return 'diverged'
    case 'local-changes':
      return 'local changes'
    case 'offline':
      return 'offline'
    case 'behind':
    case 'current':
    case undefined:
      return undefined
  }
}

/** The repository's standing in a few words, for a tooltip or a reader: `main, 3 behind`. */
export function standingWords(standing: RepositoryStanding): string {
  const branch = standing.branch ?? 'detached'
  switch (standing.state) {
    case 'current':
      return `${branch}, up to date`
    case 'behind':
      return `${branch}, ${standing.behind ?? 0} behind`
    case undefined:
      return branch
    default:
      return `${branch}, ${stateWord(standing.state)}`
  }
}
