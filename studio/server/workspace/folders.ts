/**
 * Folders as the machine's own tools know them: the one the Studio reads, the ones it read lately,
 * the system's dialog that chooses one, and the file manager that shows one.
 *
 * The recent folders are the machine's, kept in the Studio's home; a folder that is gone is not
 * listed. The dialog and the file manager open on the machine the server runs on, so they are
 * offered only where that is the reader's own: a server bound to loopback. Nothing here throws.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

import type { FolderPick, ProjectFolder } from '../../shared/contracts/repository'

import { asJsonArray, asJsonRecord, asString, parseJson } from '../json'
import { captureProcess } from '../process'
import { studioHome } from '../state/home'

/** How many folders the list keeps. */
const RECENT_KEPT = 12
/** How long the system's dialog may stay open before the Studio stops waiting for it. */
const PICK_TIMEOUT_MS = 10 * 60_000

/** A folder as a reader writes it: `~` for their home folder. */
export function displayPath(path: string, home = homedir()): string {
  if (home === '' || home === '/') return path
  if (path === home) return '~'
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path
}

/** A folder by its path, as the page shows it. */
export function folderOf(root: string): ProjectFolder {
  return { root, display: displayPath(root), name: basename(root) || root }
}

const recentFile = () => join(studioHome(), 'recent-folders.json')

function storedFolders(): string[] {
  try {
    const record = asJsonRecord(parseJson(readFileSync(recentFile(), 'utf8')))
    return (asJsonArray(record?.folders) ?? []).flatMap((entry) => asString(entry) ?? [])
  } catch {
    return []
  }
}

/** The folder was just read: it leads the recent ones. */
export function rememberFolder(root: string): void {
  try {
    const folders = [root, ...storedFolders().filter((folder) => folder !== root)]
    const file = recentFile()
    mkdirSync(dirname(file), { recursive: true })
    // written beside, then moved over: a reader never finds half a list
    const draft = `${file}.${process.pid}.tmp`
    writeFileSync(
      draft,
      `${JSON.stringify({ version: 1, folders: folders.slice(0, RECENT_KEPT) }, null, 2)}\n`,
    )
    renameSync(draft, file)
  } catch {
    // a list that cannot be kept is a convenience lost, nothing more
  }
}

/** The folders read lately that still exist, the latest first, without the one being read. */
export function recentFolders(current: string): ProjectFolder[] {
  return storedFolders()
    .filter((folder) => folder !== current && isFolder(folder))
    .map(folderOf)
}

function isFolder(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** Why the machine's own dialogs are not offered, or nothing when they are. */
function notThisMachine(): string | undefined {
  if (process.env.ASTRALE_STUDIO_FOLDER_PICKER === 'off')
    return 'The folder dialog is switched off.'
  const host = process.env.DOMAIN_STUDIO_HOST || '127.0.0.1'
  return host === '127.0.0.1' || host === 'localhost' || host === '::1'
    ? undefined
    : 'The Studio is reached from another machine: a dialog would open on the server’s.'
}

const PROMPT = 'Open a folder in Domain Studio'

/** The dialog that chooses a folder, per system: its command, and the exit code that says "cancelled". */
function pickCommand(
  start: string,
): { command: string[]; cancelled: (code: number, stderr: string) => boolean } | undefined {
  if (process.platform === 'darwin')
    return {
      command: [
        'osascript',
        '-e',
        'on run argv',
        '-e',
        'activate',
        '-e',
        'return POSIX path of (choose folder with prompt (item 1 of argv) default location (POSIX file (item 2 of argv)))',
        '-e',
        'end run',
        PROMPT,
        start,
      ],
      // "User canceled." (-128)
      cancelled: (_code, stderr) => stderr.includes('-128'),
    }
  if (process.platform === 'linux')
    return {
      command: [
        'zenity',
        '--file-selection',
        '--directory',
        `--title=${PROMPT}`,
        `--filename=${start}/`,
      ],
      cancelled: (code) => code === 1,
    }
  return undefined
}

/**
 * Ask the reader for a folder through the system's own dialog, opened on `start`. It answers the
 * folder chosen, that the dialog was dismissed, or that this machine offers none.
 */
export async function pickFolder(start: string, signal?: AbortSignal): Promise<FolderPick> {
  const away = notThisMachine()
  if (away !== undefined) return { status: 'unavailable', reason: away }
  // with no Project open, the dialog opens on the reader's home
  const dialog = pickCommand(start === '' ? homedir() : isFolder(start) ? start : dirname(start))
  if (dialog === undefined)
    return { status: 'unavailable', reason: 'This system has no folder dialog the Studio knows.' }
  const run = await captureProcess(dialog.command, {
    timeoutMs: PICK_TIMEOUT_MS,
    ...(signal ? { signal } : {}),
  })
  if (run.spawnError)
    return { status: 'unavailable', reason: 'This system’s folder dialog could not be started.' }
  if (run.timedOut || run.aborted || dialog.cancelled(run.exitCode, run.stderr))
    return { status: 'cancelled' }
  const chosen = run.stdout.trim().replace(/(?<=.)\/$/, '')
  if (run.exitCode !== 0 || chosen === '')
    return {
      status: 'unavailable',
      reason: run.stderr.trim() || 'The folder dialog gave no folder.',
    }
  return { status: 'picked', path: chosen }
}

/** Show the folder in the system's file manager. */
export async function revealFolder(
  root: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const away = notThisMachine()
  if (away !== undefined) return { ok: false, error: away }
  const opener =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
  const run = await captureProcess([opener, root], { timeoutMs: 15_000 })
  // explorer answers 1 even when it opened the folder
  return run.spawnError || (run.exitCode !== 0 && process.platform !== 'win32')
    ? { ok: false, error: run.stderr.trim() || 'The file manager could not be opened.' }
    : { ok: true }
}
