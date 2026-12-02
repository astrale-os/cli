/**
 * The Project's line for the Domains whose dependencies ask for something: each cause in a word
 * or two, and one action for all of them. Each Domain's card says its own state.
 */
import { useQuery } from '@tanstack/react-query'
import { Loader2, PackageX } from 'lucide-react'
import { useMemo } from 'react'

import { api, qk } from '@/lib/api'
import { useDependencyViews } from '@/lib/installs'

import { State } from '../workspace/state'
import { InstallButton } from './parts'
import { folderName, lineCauses } from './words'

export function InstallBanner() {
  const views = useDependencyViews()
  const { data: domains } = useQuery({ queryKey: qk.workspace, queryFn: api.workspace })
  const folders = useMemo(
    () => new Map((domains ?? []).map((domain) => [domain.id, folderName(domain.path)])),
    [domains],
  )
  const causes = lineCauses(views, folders)
  if (causes.length === 0) return null
  const kinds = [...views.values()].map((view) => view.kind)
  const installable = kinds.filter((kind) => kind === 'install' || kind === 'failed').length
  const installing = kinds.includes('installing')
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
            <State tone={cause.kind === 'installing' ? 'muted' : 'warning'}>{cause.state}</State>
          </li>
        ))}
      </ul>
      {installable > 0 && (
        <InstallButton
          domainIds={undefined}
          running={false}
          size="xs"
          variant="outline"
          label={
            installable === 1 ? (kinds.includes('failed') ? 'Try again' : 'Install') : 'Install all'
          }
          className="shrink-0"
        />
      )}
    </div>
  )
}
