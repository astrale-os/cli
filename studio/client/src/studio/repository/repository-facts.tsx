/**
 * The folder the Studio reads, as the Project page shows it: its path, copied or shown in the file
 * manager, and another folder to open. The folder is shown as it is: what git holds there is the
 * agents' (`FolderFacts`).
 */

import type { ProjectFolder } from '@shared/contracts/repository'

import { useMutation } from '@tanstack/react-query'
import { Check, Copy, FolderOpen, SquareArrowOutUpRight } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { startAgainAtProject } from '@/lib/reopen'

import { trimPath } from './words'

const ICON_BUTTON =
  'inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40'

/**
 * Opening another folder: the Studio reads its Domains from then on. The page is read again from
 * its Project level, since nothing on screen belongs to the folder being left.
 */
export function useOpenFolder() {
  const [error, setError] = useState<string>()
  const open = useMutation({
    mutationFn: api.openFolder,
    onMutate: () => setError(undefined),
    onSuccess: (result) => {
      if (!result.ok) {
        setError(result.error)
        return
      }
      startAgainAtProject()
    },
    onError: (failure) => setError(failure instanceof Error ? failure.message : String(failure)),
  })
  return { open: (path: string) => open.mutate(path), opening: open.isPending, error }
}

/**
 * Choosing a folder to open, with or without a Project open: the system's own dialog, the folder
 * chosen opened. Where the machine offers no dialog (`typing`), the reader types the path instead.
 */
export function useChooseFolder() {
  const folder = useOpenFolder()
  const [typing, setTyping] = useState(false)
  const pick = useMutation({
    mutationFn: api.pickFolder,
    onSuccess: (picked) => {
      if (picked.status === 'picked') folder.open(picked.path)
      else if (picked.status === 'unavailable') setTyping(true)
    },
    onError: () => setTyping(true),
  })
  return {
    /** opens the system's dialog; the folder chosen is opened */
    choose: () => pick.mutate(),
    /** the dialog is open, on the Studio's machine */
    choosing: pick.isPending,
    open: folder.open,
    opening: folder.opening,
    error: folder.error,
    typing,
  }
}

/**
 * What a reader does with the folder read: choose another (`useChooseFolder`), copy its path,
 * show it in the file manager.
 */
export function useFolderActions(folder: ProjectFolder) {
  const chooser = useChooseFolder()
  const [copied, setCopied] = useState(false)
  const reveal = useMutation({
    mutationFn: api.revealFolder,
    onSuccess: (shown) => {
      if (!shown.ok) toast.error('The folder could not be shown', { description: shown.error })
    },
    onError: (failure) =>
      toast.error('The folder could not be shown', {
        description: failure instanceof Error ? failure.message : String(failure),
      }),
  })
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(folder.root)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      toast.error('The path could not be copied')
    }
  }
  return {
    ...chooser,
    copy: () => void copy(),
    copied,
    reveal: () => reveal.mutate(),
  }
}

/** What the system calls showing a folder in its file manager. */
function revealLabel(): string {
  if (/mac/i.test(navigator.platform)) return 'Reveal in Finder'
  return /win/i.test(navigator.platform) ? 'Show in File Explorer' : 'Show in the file manager'
}

/** Beside a folder's path: copy it, or show it in the file manager. */
export function PathButtons({
  actions,
}: {
  actions: Pick<ReturnType<typeof useFolderActions>, 'copy' | 'copied' | 'reveal'>
}) {
  return (
    <>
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
    </>
  )
}

/** The path a reader types where the machine offers no folder dialog. */
export function PathField({
  onOpen,
  opening,
}: {
  onOpen: (path: string) => void
  opening: boolean
}) {
  const [path, setPath] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (path.trim() !== '') onOpen(path)
  }
  return (
    <form onSubmit={submit} className="flex items-center gap-1.5" data-open-folder="">
      <input
        autoFocus
        value={path}
        onChange={(event) => setPath(event.target.value)}
        placeholder="~/path/to/folder"
        aria-label="The folder to open"
        spellCheck={false}
        autoComplete="off"
        className="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 font-mono text-[11.5px] outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
      />
      <Button type="submit" size="xs" disabled={opening || path.trim() === ''}>
        {opening ? 'Opening…' : 'Open'}
      </Button>
    </form>
  )
}

/**
 * Which folder is read, on the Project page: its path on one line, with what a reader does
 * with it — copy it, show it in the file manager, open another folder.
 */
export function FolderFacts({ folder }: { folder: ProjectFolder }) {
  const actions = useFolderActions(folder)
  return (
    <div className="space-y-1.5" data-folder-facts="">
      <div className="flex items-center gap-1">
        <span
          data-folder-root={folder.root}
          title={folder.root}
          className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted-foreground"
        >
          {trimPath(folder.display, 44)}
        </span>
        <PathButtons actions={actions} />
        <button
          type="button"
          data-action="open-folder"
          aria-label="Open Folder…"
          title="Open Folder…"
          disabled={actions.choosing || actions.opening}
          onClick={actions.choose}
          className={ICON_BUTTON}
        >
          <FolderOpen className="h-3.5 w-3.5" />
        </button>
      </div>
      {actions.typing && <PathField onOpen={actions.open} opening={actions.opening} />}
      {actions.error !== undefined && (
        <p
          data-open-error=""
          role="alert"
          className="text-[11.5px] leading-relaxed text-destructive"
        >
          {actions.error}
        </p>
      )}
    </div>
  )
}
