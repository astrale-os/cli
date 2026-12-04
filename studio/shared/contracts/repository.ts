/**
 * The folder the Studio reads: the Project's root, the one the Studio was started on or opened
 * since. The Studio shows it as it is and takes no position on git: whether it is a repository, on
 * which branch, beside which working trees, is for the agents that work in it.
 */

/** A Project's folder: the one the Studio reads, or one it read lately on this machine. */
export interface ProjectFolder {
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
export type ProjectOpen =
  | { ok: true; root: string; /** the Domains found there */ domains: number }
  | { ok: false; error: string }
