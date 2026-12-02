/**
 * The Schema level of a Domain its dependencies keep from being read: in place of the canvas,
 * what is wrong in one sentence, which packages differ, one Install, its progress, and then the
 * canvas, by itself, once the Domain is read again. The raw error stays under Details.
 */
import type { ReadFailure } from '@shared/contracts/schema'
import type { ReactNode } from 'react'

import { canRead } from '@shared/contracts/dependencies'
import { useMutation } from '@tanstack/react-query'
import { Loader2, PackageX, RefreshCw } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { type DependencyView, useDependencyView } from '@/lib/installs'

import { State } from '../workspace/state'
import { CommandLine, DetailsFold, InstallButton, InstallOutput } from './parts'
import { belowSentence, differencesOf, viewState } from './words'

/** How many differing packages the page lists before saying how many more. */
const PACKAGES_SHOWN = 8

export function DependencySetup({
  domainId,
  failure,
}: {
  domainId: string
  failure: Extract<ReadFailure, { kind: 'dependencies' }>
}) {
  const view = useDependencyView(domainId)
  const refused = failure.dependencies !== undefined && !canRead(failure.dependencies)
  if (view.kind === 'ready' && refused) {
    // installed since the read was refused: the next read is on its way
    return (
      <div
        role="status"
        data-testid="dependency-setup"
        data-dependency-view="reading"
        className="flex h-full items-center justify-center gap-2 bg-canvas text-[13px] text-muted-foreground"
      >
        <Loader2 className="h-4 w-4 animate-spin" />
        Reading the Schema…
      </div>
    )
  }
  return (
    <div
      data-testid="dependency-setup"
      data-dependency-view={view.kind}
      className="h-full overflow-auto bg-canvas"
    >
      <div className="mx-auto max-w-xl space-y-4 px-6 py-16">
        {view.kind === 'ready' ? (
          <Unprovided failure={failure} />
        ) : (
          <Needed view={view} domainId={domainId} />
        )}
        {failure.details && (
          <DetailsFold>
            <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-2.5 font-mono text-[11.5px] leading-relaxed">
              {failure.details}
            </pre>
          </DetailsFold>
        )}
      </div>
    </div>
  )
}

function Headline({ children }: { children: ReactNode }) {
  return (
    <h2 className="flex items-start gap-2 text-sm font-medium leading-relaxed">
      <PackageX className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      <span>{children}</span>
    </h2>
  )
}

/** Dependencies Studio can install, is installing, or failed to. */
function Needed({
  view,
  domainId,
}: {
  view: Exclude<DependencyView, { kind: 'ready' }>
  domainId: string
}) {
  const { packages, below } = differencesOf(view.state)
  return (
    <>
      <div className="space-y-1.5">
        <Headline>
          Dependencies{' '}
          <State
            tone={view.kind === 'installing' ? 'muted' : 'warning'}
            className="ml-1 align-[1px] text-[13px] font-normal"
          >
            {viewState(view)}
          </State>
        </Headline>
        {view.kind === 'failed' && (
          <p data-install-failure className="text-[13px] leading-relaxed text-destructive">
            {view.failure.message}
          </p>
        )}
        {view.kind === 'unpinned' && (
          <p className="text-[13px] leading-relaxed text-muted-foreground">Run it yourself:</p>
        )}
      </div>

      {packages.length > 0 && <Differences packages={packages} />}
      {below > 0 && (
        <p className="text-[12.5px] text-muted-foreground">
          {belowSentence(below, packages.length > 0)}
        </p>
      )}

      {view.kind === 'unpinned' ? (
        <CommandLine command={view.state.command} />
      ) : (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <InstallButton
              domainIds={[domainId]}
              running={view.kind === 'installing'}
              label={view.kind === 'failed' ? 'Try again' : 'Install'}
            />
            {view.kind !== 'failed' && (
              <span className="min-w-0 text-[12px] text-muted-foreground">
                <code className="font-mono">{view.state.command.argv.join(' ')}</code> in{' '}
                <code className="font-mono" title={view.state.command.cwd}>
                  {folderTail(view.state.command.cwd)}
                </code>
              </span>
            )}
          </div>
          {view.kind === 'installing' && <InstallOutput lines={view.run.output} />}
          {view.kind === 'failed' && (
            <>
              <InstallOutput lines={view.failure.output.split('\n').filter(Boolean)} />
              <p className="text-[12.5px] text-muted-foreground">Or run it yourself:</p>
              <CommandLine command={view.state.command} />
            </>
          )}
        </div>
      )}
    </>
  )
}

/** The last two folders of `path`, enough to tell a Domain's own install from its Project's. */
function folderTail(path: string): string {
  const parts = path.split(/[/\\]/u).filter(Boolean)
  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : path
}

function Differences({
  packages,
}: {
  packages: readonly { name: string; locked: string; installed: string | null }[]
}) {
  const shown = packages.slice(0, PACKAGES_SHOWN)
  return (
    <table data-dependency-differences className="w-full text-[12.5px]">
      <thead className="sr-only">
        <tr>
          <th>Package</th>
          <th>Installed</th>
          <th />
          <th>Pinned</th>
        </tr>
      </thead>
      <tbody>
        {shown.map((each) => (
          <tr key={each.name} className="border-b border-border/60 last:border-0">
            <td className="py-1 pr-3 font-mono">{each.name}</td>
            <td className="py-1 pr-2 text-right text-muted-foreground">
              {each.installed ?? 'not installed'}
            </td>
            <td className="py-1 text-muted-foreground" aria-hidden>
              →
            </td>
            <td className="py-1 pl-2">{each.locked}</td>
          </tr>
        ))}
        {packages.length > shown.length && (
          <tr>
            <td colSpan={4} className="py-1 text-muted-foreground">
              {packages.length - shown.length} more
            </td>
          </tr>
        )}
      </tbody>
    </table>
  )
}

/**
 * The dependencies are installed as the lockfile pins them, and still do not provide what the
 * Domain imports: what the lockfile pins needs changing, which no install does.
 */
function Unprovided({ failure }: { failure: ReadFailure }) {
  const refresh = useMutation({ mutationFn: api.refreshWorkspace })
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Headline>{failure.message}</Headline>
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          Its lockfile pins this version. Update it in package.json, then install.
        </p>
      </div>
      <Button
        size="sm"
        variant="outline"
        disabled={refresh.isPending}
        onClick={() => refresh.mutate()}
      >
        <RefreshCw className={refresh.isPending ? 'animate-spin' : undefined} />
        Read again
      </Button>
    </div>
  )
}
