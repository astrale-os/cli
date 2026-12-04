/**
 * The Project's line for the Domains whose dependencies ask for something: each cause in a word
 * or two, and one action for all of them. Each Domain's card says its own state.
 */
import { useQuery } from '@tanstack/react-query'
import { Loader2, PackageX } from 'lucide-react'
import { useMemo } from 'react'

import { api, qk } from '@/lib/api'
import { useDependencyViews } from '@/lib/installs'

import { State } from '../project/state'
import { InstallButton, WritesLockfile } from './parts'
import { folderName, lineCauses } from './words'

export function InstallBanner() {
  const views = useDependencyViews()
  const { data: domains } = useQuery({ queryKey: qk.projectDomains, queryFn: api.projectDomains })
  const folders = useMemo(
    () => new Map((domains ?? []).map((domain) => [domain.id, folderName(domain.path)])),
    [domains],
  )
  const causes = lineCauses(views, folders)
  if (causes.length === 0) return null
  const all = [...views.entries()]
  const installable = all.filter(
    ([, view]) => view.kind === 'install' || view.kind === 'failed' || view.kind === 'unpinned',
  )
  // those no lockfile pins are installed only when named, their lockfile written by this click
  const unpinned = installable.some(([, view]) => view.kind === 'unpinned')
  const retry = installable.some(
    ([, view]) => view.kind === 'failed' || (view.kind === 'unpinned' && view.failure),
  )
  const installing = all.some(([, view]) => view.kind === 'installing')
  return (
    <div
      role="status"
      data-testid="install-banner"
      className="flex h-8 shrink-0 items-center gap-3 border-b bg-background px-4 text-[13px]"
    >
      {installing ? (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
      ) : (
        <PackageX className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
      )}
      <span className="shrink-0 text-muted-foreground">Dependencies</span>
      <ul className="flex min-w-0 flex-1 items-center gap-4 overflow-hidden">
        {causes.map((cause) => (
          <li
            key={cause.kind}
            data-install-cause={cause.kind}
            className="flex min-w-0 items-center gap-1.5"
          >
            <span className="truncate font-medium">{cause.who}</span>
            <State tone={cause.tone}>{cause.state}</State>
          </li>
        ))}
      </ul>
      {unpinned && <WritesLockfile className="shrink-0" />}
      {installable.length > 0 && (
        <InstallButton
          domainIds={unpinned ? installable.map(([id]) => id) : undefined}
          running={false}
          writeLockfile={unpinned}
          size="xs"
          variant="outline"
          label={installable.length === 1 ? (retry ? 'Try again' : 'Install') : 'Install all'}
          className="shrink-0"
        />
      )}
    </div>
  )
}
