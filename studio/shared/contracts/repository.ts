/**
 * The folder the Studio reads, and the git repository it stands in: what tells a reader where they
 * are before anything is compared. Reading it runs git in that folder and nothing else; it never
 * touches the network.
 *
 * The folder is the Workspace's root: the one the Studio was started on, or opened since. It may be the top of a
 * repository, a folder inside one, a linked worktree of one, or no repository at all.
 */

/** One working tree of a repository: its main one, or a linked worktree. */
export interface Worktree {
  /** its folder */
  path: string
  /** the branch checked out there; none for a detached `HEAD` */
  branch?: string
  /** its `HEAD`, 40 hexadecimal characters; none before the first commit */
  head?: string
  /** the repository's main working tree, the one that holds `.git` */
  main: boolean
  /** the working tree the Workspace's folder stands in */
  current: boolean
}

/** Where the checked-out branch stands against the branch it tracks. */
export interface Upstream {
  /** `origin/main` */
  name: string
  /** commits the branch has that its upstream lacks */
  ahead: number
  /** commits the upstream has that the branch lacks */
  behind: number
}

export interface RepositoryState {
  /** the top folder of the working tree the Workspace stands in */
  top: string
  /** the Workspace's folder under `top`, POSIX-style; empty when it is the top itself */
  within: string
  /** the branch checked out; none for a detached `HEAD` */
  branch?: string
  /** `HEAD`, 40 hexadecimal characters; none before the first commit */
  head?: string
  /** none when the branch tracks no other, or `HEAD` is detached */
  upstream?: Upstream
  /**
   * Files that differ from `HEAD` under the Workspace's folder: tracked changes and untracked
   * files; ignored files never count.
   */
  changed: number
  /** every working tree of the repository, the main one first; this one among them */
  worktrees: Worktree[]
}

/** Why a folder has no repository to read. */
export type RepositoryAbsence =
  /** the folder stands in no git repository: one can be initialized there */
  | 'not-a-repository'
  /** git is not installed, or did not answer */
  | 'git-unavailable'

/** The Workspace's folder and its repository. */
export interface WorkspaceRepository {
  /** the folder the Studio reads, absolute */
  root: string
  /** `root` as a reader writes it: `~` for their home folder */
  display: string
  git: RepositoryState | null
  /** why `git` is null */
  absent?: RepositoryAbsence
}

/** What initializing a repository answers: the folder as it now reads, or why nothing was done. */
export type RepositoryInit =
  | { ok: true; repository: WorkspaceRepository; ignored: boolean }
  | { ok: false; error: string }

/** A folder the Studio read lately, on this machine. */
export interface RecentFolder {
  /** absolute */
  root: string
  /** `root` as a reader writes it: `~` for their home folder */
  display: string
  /** its own name: the last part of its path */
  name: string
}

/** What the system's folder dialog answered. */
export type FolderPick =
  | { status: 'picked'; path: string }
  /** the reader dismissed the dialog */
  | { status: 'cancelled' }
  /** this machine offers no dialog: the reader types the folder's path instead */
  | { status: 'unavailable'; reason: string }

/** What opening another folder answers: the folder now read, or why nothing changed. */
export type WorkspaceOpen =
  | { ok: true; root: string; /** the Domains found there */ domains: number }
  | { ok: false; error: string }

/** The line `.gitignore` gains with a new repository: the Studio's cache is no source. */
export const STUDIO_CACHE_IGNORE = '.domain-studio/.cache/'
