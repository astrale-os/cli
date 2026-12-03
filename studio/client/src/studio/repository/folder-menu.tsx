/**
 * The folder crumb's menu, as an editor's: the folder being read by its name and path, with copy
 * and reveal; **Open Folder…**, which asks through the system's own dialog; and the folders read
 * lately, each one click away. Where the machine offers no dialog, the path is typed.
 */

import type { RecentFolder, WorkspaceRepository } from '@shared/contracts/repository'

import { useQuery } from '@tanstack/react-query'
import { Check, Copy, Folder, FolderOpen, LayoutGrid, SquareArrowOutUpRight } from 'lucide-react'

import { api, qk } from '@/lib/api'
import { useUI } from '@/lib/store'
import { cn } from '@/lib/utils'

import { useProjectView } from '../project/store'
import { PathField, revealLabel, useFolderActions } from './repository-facts'
import { repositoryName, trimPath } from './words'

const ITEM =
  'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:opacity-60'
const ICON_BUTTON =
  'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40'

export function FolderMenu({
  repository,
  onClose,
}: {
  repository: WorkspaceRepository
  onClose: () => void
}) {
  const openWorkspace = useUI((state) => state.openWorkspace)
  const setHome = useProjectView((state) => state.setHome)
  const actions = useFolderActions(repository)
  // read when the menu opens: what was read lately changes only by opening folders
  const { data: recent = [] } = useQuery({ queryKey: qk.recentFolders, queryFn: api.recentFolders })
  const busy = actions.choosing || actions.opening
  return (
    <div data-folder-menu="" role="menu">
      <div className="flex items-center gap-1 px-2 pb-1.5 pt-1">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold">{repositoryName(repository)}</div>
          <div
            data-repository-root={repository.root}
            title={repository.root}
            className="truncate font-mono text-[11px] text-muted-foreground"
          >
            {trimPath(repository.display, 40)}
          </div>
        </div>
        <button
          type="button"
          data-action="copy-path"
          aria-label="Copy the path"
          title="Copy the path"
          onClick={actions.copy}
          className={ICON_BUTTON}
        >
          {actions.copied ? (
            <Check className="h-3.5 w-3.5 text-success" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
        </button>
        <button
          type="button"
          data-action="reveal-folder"
          aria-label={revealLabel()}
          title={revealLabel()}
          onClick={actions.reveal}
          className={ICON_BUTTON}
        >
          <SquareArrowOutUpRight className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="border-t border-border/60 pt-1">
        <button
          type="button"
          role="menuitem"
          data-action="all-projects"
          onClick={() => {
            onClose()
            openWorkspace()
            setHome(true)
          }}
          className={ITEM}
        >
          <LayoutGrid aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate font-medium">All Projects</span>
        </button>
        <button
          type="button"
          role="menuitem"
          data-action="open-folder"
          disabled={busy}
          onClick={actions.choose}
          className={ITEM}
        >
          <FolderOpen aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate font-medium">
            {actions.choosing
              ? 'Choose a folder in the dialog…'
              : actions.opening
                ? 'Opening…'
                : 'Open Folder…'}
          </span>
        </button>
        {actions.typing && (
          <div className="px-2 pb-1 pt-0.5">
            <PathField onOpen={actions.open} opening={actions.opening} />
          </div>
        )}
        {actions.error !== undefined && (
          <p
            data-open-error=""
            role="alert"
            className="px-2 pb-1 text-[11.5px] leading-relaxed text-destructive"
          >
            {actions.error}
          </p>
        )}
      </div>

      {recent.length > 0 && (
        <div className="mt-1 border-t border-border/60 pt-1" data-recent-folders="">
          <div className="px-2 pb-0.5 pt-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Recent
          </div>
          <ul className="max-h-64 overflow-y-auto">
            {recent.map((folder) => (
              <li key={folder.root}>
                <RecentRow
                  folder={folder}
                  disabled={busy}
                  onOpen={() => actions.open(folder.root)}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function RecentRow({
  folder,
  disabled,
  onOpen,
}: {
  folder: RecentFolder
  disabled: boolean
  onOpen: () => void
}) {
  return (
    <button
      type="button"
      role="menuitem"
      data-recent-folder={folder.root}
      title={folder.root}
      disabled={disabled}
      onClick={onOpen}
      className={cn(ITEM, 'items-baseline')}
    >
      <Folder aria-hidden className="h-3.5 w-3.5 shrink-0 self-center text-muted-foreground" />
      <span className="shrink-0 truncate font-medium">{folder.name}</span>
      <span className="min-w-0 flex-1 truncate text-right font-mono text-[11px] text-muted-foreground">
        {trimPath(folder.display, 30)}
      </span>
    </button>
  )
}
