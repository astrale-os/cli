/**
 * The Project's small dialogs. None has a backend yet: each waits (`simulate`), changes nothing,
 * and says so.
 */

import { ChevronsUpDown, Loader2 } from 'lucide-react'
import { type FormEvent, type ReactNode, useEffect, useId, useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

import { DomainGlyph } from '../workspace/marks'
import { counted, domainName } from '../workspace/words'
import { simulate } from './fixtures'

const INPUT =
  'h-9 w-full rounded-md border border-input bg-transparent px-3 text-[13px] placeholder:text-muted-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-60'

export interface DialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Says an action was pressed and nothing happened, the same way everywhere. */
export const saidPrototype = (what: string) =>
  toast(what, { description: 'Prototype: nothing was changed.' })

/** A dialog of one text field and one action. */
function FieldDialog({
  open,
  onOpenChange,
  title,
  description,
  label,
  placeholder,
  action,
  destructive = false,
  ready,
  under,
  children,
  onDone,
}: DialogProps & {
  title: string
  description?: ReactNode
  label: string
  placeholder?: string
  action: string
  destructive?: boolean
  ready: (value: string) => boolean
  under?: (value: string) => ReactNode
  /** what else it asks, under the field */
  children?: ReactNode
  onDone: (value: string) => void
}) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const id = useId()
  useEffect(() => {
    if (open) setValue('')
  }, [open])
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!ready(value) || busy) return
    setBusy(true)
    await simulate()
    setBusy(false)
    onOpenChange(false)
    onDone(value)
  }
  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent
        className="max-w-md"
        {...(description === undefined ? { 'aria-describedby': undefined } : {})}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description !== undefined && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor={id} className="text-[12.5px] font-medium">
              {label}
            </label>
            <input
              id={id}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder={placeholder}
              disabled={busy}
              autoComplete="off"
              spellCheck={false}
              className={INPUT}
            />
            {under && (
              <p className="min-h-4 truncate font-mono text-[11.5px] text-muted-foreground">
                {under(value)}
              </p>
            )}
          </div>
          {children}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              variant={destructive ? 'destructive' : 'default'}
              disabled={!ready(value) || busy}
            >
              {busy && <Loader2 className="animate-spin" />}
              {action}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const slug = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

export function NewProjectDialog(props: DialogProps) {
  return (
    <FieldDialog
      {...props}
      title="New Project"
      label="Name"
      placeholder="Field service"
      action="Create"
      ready={(value) => slug(value) !== ''}
      under={(value) => (slug(value) ? `~/.astrale/studio/projects/${slug(value)}` : '')}
      onDone={(value) => saidPrototype(`${value.trim()} would be created`)}
    />
  )
}

export function ConnectRepoDialog(props: DialogProps) {
  return (
    <FieldDialog
      {...props}
      title="Connect a repo"
      description="It is cloned into the Project, and its Domains appear on the map."
      label="Repository"
      placeholder="github.com/acme/domains"
      action="Connect"
      ready={(value) => /^\S+\/\S+$/.test(value.trim())}
      onDone={(value) => saidPrototype(`${value.trim()} would be connected`)}
    />
  )
}

/** Asks for the instance's name: what it erases cannot be had back. */
export function ResetDialog({
  instance,
  datasets,
  ...props
}: DialogProps & { instance: string; datasets: readonly DatasetChoice[] }) {
  const [reload, setReload] = useState('')
  const id = useId()
  return (
    <FieldDialog
      {...props}
      title={`Reset ${instance}`}
      description="Erases the data of every Domain installed there. It cannot be undone."
      label={`Type ${instance} to confirm`}
      action="Reset"
      destructive
      ready={(value) => value === instance}
      onDone={() => saidPrototype(`${instance} would be reset`)}
    >
      {datasets.length > 0 && (
        <div className="space-y-1.5">
          <label htmlFor={id} className="text-[12.5px] font-medium">
            Then import
          </label>
          <div className="relative">
            <select
              id={id}
              value={reload}
              onChange={(event) => setReload(event.target.value)}
              className={cn(INPUT, 'appearance-none pr-9')}
            >
              <option value="">Nothing</option>
              {datasets.map((dataset) => (
                <option key={dataset.id} value={dataset.id}>
                  {dataset.label}
                </option>
              ))}
            </select>
            <ChevronsUpDown
              aria-hidden
              className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            />
          </div>
        </div>
      )}
    </FieldDialog>
  )
}

/** A Dataset a Domain of the Project declares. */
export interface DatasetChoice {
  id: string
  label: string
  origin: string
  nodes?: number
  /** its Domain is not installed there: it has nowhere to go */
  nowhere: boolean
}

/** One Dataset, loaded into the instance: a Dataset is an import, not a place. */
export function ImportDialog({
  instance,
  datasets,
  reading,
  ...props
}: DialogProps & { instance: string; datasets: readonly DatasetChoice[]; reading: boolean }) {
  const [chosen, setChosen] = useState<string>()
  const [busy, setBusy] = useState(false)
  const choice = datasets.find((dataset) => dataset.id === chosen && !dataset.nowhere)
  const importIt = async () => {
    if (!choice) return
    setBusy(true)
    await simulate()
    setBusy(false)
    props.onOpenChange(false)
    saidPrototype(`${choice.label} would be imported into ${instance}`)
  }
  return (
    <Dialog open={props.open} onOpenChange={(next) => !busy && props.onOpenChange(next)}>
      <DialogContent className="max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Import a Dataset into {instance}</DialogTitle>
        </DialogHeader>
        {datasets.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">
            {reading ? 'Reading the Datasets…' : 'No Domain of this Project declares a Dataset.'}
          </p>
        ) : (
          <div role="radiogroup" aria-label="Dataset" className="-mx-2">
            {datasets.map((dataset) => (
              <label
                key={dataset.id}
                data-dataset={dataset.id}
                className={cn(
                  'flex items-center gap-2.5 rounded-md px-2 py-2 text-[13px]',
                  dataset.nowhere ? 'text-muted-foreground' : 'cursor-pointer hover:bg-accent',
                )}
              >
                <input
                  type="radio"
                  name="dataset"
                  checked={choice?.id === dataset.id}
                  disabled={dataset.nowhere}
                  onChange={() => setChosen(dataset.id)}
                  className="h-4 w-4 shrink-0 accent-primary"
                />
                <DomainGlyph origin={dataset.origin} className="h-4 w-4" />
                <span className="min-w-0 truncate font-medium">{dataset.label}</span>
                <span className="ml-auto shrink-0 text-[12px] text-muted-foreground">
                  {dataset.nowhere
                    ? `${domainName(dataset.origin)} not installed`
                    : dataset.nodes !== undefined && counted(dataset.nodes, 'Node')}
                </span>
              </label>
            ))}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => props.onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button size="sm" disabled={!choice || busy} onClick={importIt}>
            {busy && <Loader2 className="animate-spin" />}
            Import
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
