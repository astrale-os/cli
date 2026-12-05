/**
 * The Project's git repositories, as the Studio keeps them current with their default branch.
 *
 * A repository needs the person only when keeping it current takes them: its own changes stand in
 * the way, its default branch went two ways, it is on another branch while the default one moved,
 * it cannot be fetched for a long time, or it is behind while "Keep up to date" is off. A
 * repository current, or brought current, needs nothing and says nothing.
 */

/** What a repository needs of the person to be current. */
export type RepositoryNeed = 'behind' | 'local-changes' | 'diverged' | 'other-branch' | 'offline'

/** Needs, worst first: the Project says its worst one. */
export const REPOSITORY_NEEDS: readonly RepositoryNeed[] = [
  'diverged',
  'local-changes',
  'other-branch',
  'behind',
  'offline',
]

/** One repository of the Project. */
export interface RepositoryStanding {
  /** its folder, from the Project's; the Project folder's own name when it is the Project's own */
  readonly name: string
  /** what it needs of the person; none when it is current or kept current */
  readonly need?: RepositoryNeed
  /** the branch it is on, said of `other-branch`; none on a detached HEAD */
  readonly branch?: string
}

/** What `GET /api/project/repositories` answers. */
export interface ProjectRepositories {
  /** whether the Studio fast-forwards each repository on its default branch by itself */
  readonly keepUpToDate: boolean
  /** every repository of the Project */
  readonly repositories: readonly RepositoryStanding[]
}

/** What the Project's header says: its worst need, and every repository that has one. */
export interface RepositorySignal {
  readonly need: RepositoryNeed
  /** the one word that names it */
  readonly word: string
  /** the repositories that need the person, worst first */
  readonly repositories: readonly (RepositoryStanding & { readonly need: RepositoryNeed })[]
  /** whether one of them is brought current by a fast-forward: what Update does */
  readonly updatable: boolean
}

/** The word that names what one repository needs. */
export function needWord(standing: Pick<RepositoryStanding, 'need' | 'branch'>): string {
  switch (standing.need) {
    case 'behind':
      return 'Behind'
    case 'local-changes':
      return 'Local changes'
    case 'diverged':
      return 'Diverged'
    case 'other-branch':
      return standing.branch === undefined ? 'Detached' : `On ${standing.branch}`
    case 'offline':
      return 'Offline'
    case undefined:
      return 'Up to date'
  }
}

const rank = (need: RepositoryNeed): number => REPOSITORY_NEEDS.indexOf(need)

/** The one signal the Project shows, or none when no repository needs the person. */
export function repositorySignal(
  repositories: readonly RepositoryStanding[],
): RepositorySignal | undefined {
  const needing = repositories
    .filter((one): one is RepositoryStanding & { need: RepositoryNeed } => one.need !== undefined)
    .toSorted((a, b) => rank(a.need) - rank(b.need) || a.name.localeCompare(b.name))
  const worst = needing[0]
  if (!worst) return undefined
  return {
    need: worst.need,
    word: needWord(worst),
    repositories: needing,
    updatable: needing.some((one) => one.need === 'behind'),
  }
}
