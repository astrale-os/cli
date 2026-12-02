/**
 * A slim line over a Domain that opens without its dependencies: what is read anyway (its
 * sources, or the Schema as last read), why, and the one action that fixes it. It blocks nothing.
 */
import { Loader2, PackageX } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { type DependencyView, useDependencyView } from '@/lib/installs'

import { State } from '../workspace/state'
import { CommandLine, InstallButton, InstallOutput } from './parts'
import { dependencyHeadline, viewState } from './words'

export function DependencyBar({
  domainId,
  lead,
}: {
  domainId: string
  /** What the reader sees anyway, e.g. "Reading sources only". */
  lead: string
}) {
  const view = useDependencyView(domainId)
  const [open, setOpen] = useState(false)
  if (view.kind === 'ready') return null
  const installing = view.kind === 'installing'
  return (
    <>
      <div
        role="status"
        data-testid="dependency-bar"
        data-dependency-view={view.kind}
        className="flex h-8 shrink-0 items-center gap-3 border-b bg-background px-4 text-[13px]"
      >
        {installing ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
        ) : (
          <PackageX className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
        )}
        <span className="shrink-0 text-muted-foreground">Dependencies</span>
        <State tone={installing ? 'muted' : 'warning'}>{viewState(view)}</State>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          {installing ? view.run.output.at(-1) : lead}
        </span>
        {(view.kind === 'failed' || view.kind === 'unpinned' || installing) && (
          <Button size="xs" variant="ghost" className="shrink-0" onClick={() => setOpen(true)}>
            Details
          </Button>
        )}
        {(view.kind === 'install' || view.kind === 'failed') && (
          <InstallButton
            domainIds={[domainId]}
            running={false}
            size="xs"
            variant="outline"
            label={view.kind === 'failed' ? 'Try again' : 'Install'}
            className="shrink-0"
          />
        )}
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl" data-testid="dependency-bar-details">
          <DialogHeader>
            <DialogTitle>{dependencyHeadline(view.state)}</DialogTitle>
          </DialogHeader>
          <BarDetails view={view} />
        </DialogContent>
      </Dialog>
    </>
  )
}

function BarDetails({ view }: { view: Exclude<DependencyView, { kind: 'ready' }> }) {
  return (
    <div className="space-y-3 text-[13px]">
      {view.kind === 'failed' && <p className="text-destructive">{view.failure.message}</p>}
      {view.kind === 'installing' && <InstallOutput lines={view.run.output} />}
      {view.kind === 'failed' && (
        <InstallOutput lines={view.failure.output.split('\n').filter(Boolean)} />
      )}
      <p className="text-muted-foreground">
        {view.kind === 'unpinned' ? 'Run it yourself:' : 'Or run it yourself:'}
      </p>
      <CommandLine command={view.state.command} />
    </div>
  )
}

/** The Domain page's line on its dependencies, when they ask for something. */
export function DependencyCallout({ domainId }: { domainId: string }) {
  const view = useDependencyView(domainId)
  if (view.kind === 'ready') return null
  return (
    <div data-dependency-callout={view.kind} className="space-y-1.5 text-[13px]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="text-muted-foreground">Dependencies</span>
        <State tone={view.kind === 'installing' ? 'muted' : 'warning'}>{viewState(view)}</State>
        {view.kind !== 'unpinned' && (
          <InstallButton
            domainIds={[domainId]}
            running={view.kind === 'installing'}
            size="xs"
            variant="outline"
            label={view.kind === 'failed' ? 'Try again' : 'Install'}
          />
        )}
      </div>
      {view.kind === 'failed' && (
        <p className="text-[12.5px] leading-relaxed text-destructive">{view.failure.message}</p>
      )}
      {view.kind === 'unpinned' && <CommandLine command={view.state.command} />}
    </div>
  )
}
