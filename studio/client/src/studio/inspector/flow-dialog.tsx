/** A handler's business flow, with source drill-down wherever Build can read the code. */
import type { FlowPlace, HandlerFlow } from '@shared/contracts/schema'

import { GitFork, X } from 'lucide-react'
import { useMemo, useState } from 'react'

import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { FlowGraph, FlowStanding } from '@/flow-graph/flow-graph'
import { businessFlow } from '@/flow-graph/graph'
import { words } from '@/flow-graph/words'

import type { FunctionBehavior } from './behavior'

import { useCodeOpener } from './code'

export function FlowOpener({
  flow,
  title,
  domain,
  behavior,
}: {
  flow: HandlerFlow
  title: string
  /** the Domain's short name */
  domain: string
  behavior: FunctionBehavior
}) {
  const [open, setOpen] = useState(false)
  const openCode = useCodeOpener()
  const model = useMemo(
    () =>
      businessFlow(flow, {
        workflow: behavior.runsAs === 'workflow',
        reaches: behavior.reaches,
        output: behavior.output.fields.map((f) => f.name),
      }),
    [flow, behavior],
  )
  const doc = flow.doc?.replace(/\s+/g, ' ').match(/^.*?(?:[.!?](?=\s|$)|$)/)?.[0]
  return (
    <>
      <span className="inline-flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-flow-open=""
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2 py-0.5 font-medium transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 cursor-pointer"
        >
          <GitFork aria-hidden className="size-3.5 text-muted-foreground" />
          See the flow
        </button>
        <FlowStanding complete={flow.complete} unknowns={model.unknowns} />
      </span>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          data-flow-dialog=""
          hideClose
          // opened, it reads at rest: focus stays off the first step
          onOpenAutoFocus={(event) => event.preventDefault()}
          className="flex max-h-[90vh] w-[min(94vw,940px)] max-w-none flex-col gap-0 overflow-hidden p-0"
        >
          <header className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-b px-4 py-3">
            <DialogTitle className="text-title [overflow-wrap:anywhere]">
              {words(title.split('.').at(-1)!)}
            </DialogTitle>
            <DialogDescription className="text-label text-muted-foreground">
              {domain}
              {' · '}
              {title}
            </DialogDescription>
            <FlowStanding complete={flow.complete} unknowns={model.unknowns} />
            <DialogClose
              aria-label="Close"
              className="ml-auto grid size-7 place-items-center rounded-md border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 cursor-pointer"
            >
              <X className="size-4" aria-hidden />
            </DialogClose>
          </header>
          <div className="min-h-0 flex-1 overflow-auto px-4 py-4">
            {doc && <p className="mb-3 max-w-prose text-body">{doc}</p>}
            <FlowGraph
              model={model}
              open={
                openCode === undefined
                  ? undefined
                  : (place: FlowPlace) =>
                      openCode({
                        file: place.file,
                        line: place.line,
                        endLine: place.endLine,
                        title,
                      })
              }
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
