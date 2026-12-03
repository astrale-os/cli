/**
 * A Studio launched with no Project open: the one thing it offers is to open one — a folder
 * chosen through the system's own dialog, one read lately, or a path typed where the machine
 * offers no dialog. Whichever page opens it, every page starts again from it.
 *
 * Deliberately plain: the Projects home is drawn elsewhere; this is the state it replaces.
 */

import type { StudioEvent } from '@shared/contracts/runtime'

import { useMutation, useQuery } from '@tanstack/react-query'
import { Folder, FolderOpen } from 'lucide-react'
import { useState } from 'react'

import { AstraleMark } from '@/components/astrale-mark'
import { Button } from '@/components/ui/button'
import { api, qk } from '@/lib/api'
import { startAgainAtWorkspace } from '@/lib/reopen'
import { useEventStream } from '@/lib/sse'
import { PathField, useOpenFolder } from '@/studio/repository/repository-facts'
import { trimPath } from '@/studio/repository/words'

export function NoProject() {
  const folder = useOpenFolder()
  const [typing, setTyping] = useState(false)
  const { data: recent = [] } = useQuery({ queryKey: qk.recentFolders, queryFn: api.recentFolders })
  const pick = useMutation({
    mutationFn: api.pickFolder,
    onSuccess: (picked) => {
      if (picked.status === 'picked') folder.open(picked.path)
      else if (picked.status === 'unavailable') setTyping(true)
    },
    onError: () => setTyping(true),
  })
  // another page, or the app around this one, opened a Project
  useEventStream((event: StudioEvent) => {
    if (event.type === 'folder') startAgainAtWorkspace()
  })
  const busy = pick.isPending || folder.opening

  return (
    <main
      data-no-project=""
      className="flex h-full items-center justify-center bg-background p-6 text-foreground"
    >
      <div className="flex w-full max-w-sm flex-col gap-5">
        <div className="flex flex-col items-center gap-2 text-center">
          <AstraleMark className="h-8 w-8 text-muted-foreground" aria-hidden />
          <h1 className="text-[15px] font-semibold">No Project open</h1>
          <p className="text-[13px] text-muted-foreground">
            Open a folder that holds a Project to read its Domains.
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Button
            data-action="choose-folder"
            onClick={() => pick.mutate()}
            disabled={busy}
            className="w-full"
          >
            <FolderOpen className="h-4 w-4" />
            {pick.isPending ? 'Choosing…' : folder.opening ? 'Opening…' : 'Open Folder…'}
          </Button>
          {typing ? (
            <PathField onOpen={folder.open} opening={folder.opening} />
          ) : (
            <button
              type="button"
              onClick={() => setTyping(true)}
              className="self-center text-[12px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              Type a path instead
            </button>
          )}
          {folder.error && (
            <p role="alert" data-open-error="" className="text-[12px] text-destructive">
              {folder.error}
            </p>
          )}
        </div>

        {recent.length > 0 && (
          <section className="flex flex-col gap-1" aria-label="Recent folders">
            <h2 className="px-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Recent
            </h2>
            {recent.map((item) => (
              <button
                key={item.root}
                type="button"
                data-recent-folder={item.root}
                disabled={busy}
                onClick={() => folder.open(item.root)}
                title={item.root}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:opacity-60"
              >
                <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="truncate font-medium">{item.name}</span>
                <span className="ml-auto truncate font-mono text-[11px] text-muted-foreground">
                  {trimPath(item.display, 32)}
                </span>
              </button>
            ))}
          </section>
        )}
      </div>
    </main>
  )
}
