/**
 * The Project's small dialogs. None has a backend yet: each waits (`simulate`), changes nothing,
 * and says so.
 */

import { Dices, Loader2 } from 'lucide-react'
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
import { type Seed, simulate, SIZES } from './fixtures'
import { compact } from './live'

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
  seed,
  onReset,
  ...props
}: DialogProps & { instance: string; seed: Seed; onReset: () => void }) {
  const to = seed.kind === 'empty' ? 'empty' : seed.label
  return (
    <FieldDialog
      {...props}
      title={`Reset ${instance}`}
      description={
        seed.kind === 'empty'
          ? 'Erases its data, as it started. It cannot be undone.'
          : `Its data returns to ${seed.label}: every change since is erased. It cannot be undone.`
      }
      label={`Type ${instance} to confirm`}
      action="Reset"
      destructive
      ready={(value) => value === instance}
      onDone={() => {
        onReset()
        saidPrototype(`${instance} would be reset to ${to}`)
      }}
    />
  )
}

/**
 * A Dataset a Domain of the Project declares. Its kind is how it is declared: Node by Node
 * (`defineDataset`, static), or generated from Shapes at a size (`defineDraw`, dynamic).
 */
export type DatasetChoice = {
  id: string
  label: string
  origin: string
  /** its Domain is not installed there: it has nowhere to go */
  nowhere: boolean
  /** a fixture standing for a declaration no Domain makes yet */
  sample?: boolean
} & ({ kind: 'static'; nodes?: number } | { kind: 'dynamic'; sizes: readonly number[] })

/** `1K–100K`: the sizes a generated Dataset can be drawn at. */
const sizeRange = (sizes: readonly number[]) =>
  sizes.length === 0
    ? undefined
    : sizes.length === 1
      ? compact(sizes[0]!)
      : `${compact(sizes[0]!)}–${compact(sizes[sizes.length - 1]!)}`

/**
 * The Dataset an instance starts from, any one the Project's Domains declare, in one list: a
 * generated one is drawn at the size chosen under it. It replaces what the instance holds.
 */
export function ImportDialog({
  instance,
  datasets,
  reading,
  onImported,
  ...props
}: DialogProps & {
  instance: string
  datasets: readonly DatasetChoice[]
  reading: boolean
  onImported: (seed: Seed) => void
}) {
  const [chosen, setChosen] = useState<string>()
  const [size, setSize] = useState<number>(SIZES[1])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (props.open) setChosen(undefined)
  }, [props.open])
  const picked = datasets.find((dataset) => dataset.id === chosen && !dataset.nowhere)
  const sizes = picked?.kind === 'dynamic' && picked.sizes.length > 0 ? picked.sizes : SIZES
  // a size the chosen Dataset is not declared at is its middle one
  const drawn = sizes.includes(size) ? size : sizes[Math.floor(sizes.length / 2)]!
  const seed: Seed | undefined = !picked
    ? undefined
    : picked.kind === 'static'
      ? { kind: 'static', label: picked.label, origin: picked.origin, modified: false }
      : { kind: 'dynamic', label: picked.label, size: drawn, modified: false }
  const importIt = async () => {
    if (!seed) return
    setBusy(true)
    await simulate()
    setBusy(false)
    props.onOpenChange(false)
    onImported(seed)
    saidPrototype(`${seed.label} would be imported into ${instance}`)
  }
  return (
    <Dialog open={props.open} onOpenChange={(next) => !busy && props.onOpenChange(next)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Import a Dataset into {instance}</DialogTitle>
          <DialogDescription>It replaces what {instance} holds.</DialogDescription>
        </DialogHeader>
        <div
          role="radiogroup"
          aria-label="Dataset"
          data-testid="dataset-list"
          className="-mx-2 max-h-80 overflow-y-auto"
        >
          {datasets.length === 0 ? (
            <p className="px-2 py-1.5 text-[12.5px] text-muted-foreground">
              {reading ? 'Reading the Datasets…' : 'No Domain of this Project declares one.'}
            </p>
          ) : (
            datasets.map((dataset) => (
              <div key={dataset.id}>
                <DatasetLine
                  dataset={dataset}
                  chosen={chosen}
                  onChoose={setChosen}
                  trailing={
                    dataset.nowhere
                      ? `${domainName(dataset.origin)} not installed`
                      : dataset.kind === 'dynamic'
                        ? sizeRange(dataset.sizes)
                        : dataset.nodes !== undefined && counted(dataset.nodes, 'Node')
                  }
                />
                {picked?.id === dataset.id && dataset.kind === 'dynamic' && (
                  <SizeChoice sizes={sizes} size={drawn} onSize={setSize} disabled={busy} />
                )}
              </div>
            ))
          )}
        </div>
        <div className="flex justify-end gap-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => props.onOpenChange(false)}
          >
            Cancel
          </Button>
          <Button size="sm" disabled={!seed || busy} onClick={importIt} data-action="import">
            {busy && <Loader2 className="animate-spin" />}
            Import
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function DatasetLine({
  dataset,
  chosen,
  onChoose,
  trailing,
}: {
  dataset: DatasetChoice
  chosen: string | undefined
  onChoose: (id: string) => void
  trailing?: ReactNode
}) {
  const disabled = dataset.nowhere
  return (
    <label
      data-dataset={dataset.id}
      data-dataset-kind={dataset.kind}
      {...(dataset.sample ? { 'data-sample': '' } : {})}
      className={cn(
        'flex items-center gap-2.5 rounded-md px-2 py-2 text-[13px]',
        disabled ? 'text-muted-foreground' : 'cursor-pointer hover:bg-accent',
      )}
    >
      <input
        type="radio"
        name="dataset"
        checked={chosen === dataset.id}
        disabled={disabled}
        onChange={() => onChoose(dataset.id)}
        className="h-4 w-4 shrink-0 accent-primary"
      />
      <DomainGlyph origin={dataset.origin} className="h-4 w-4" />
      <span className="min-w-0 truncate font-medium">{dataset.label}</span>
      {dataset.kind === 'dynamic' && (
        <Dices
          role="img"
          aria-label="Generated at a size"
          className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
        />
      )}
      <span className="ml-auto shrink-0 text-[12px] tabular-nums text-muted-foreground">
        {trailing}
      </span>
    </label>
  )
}

/** How large a generated Dataset is drawn, chosen once it is. */
function SizeChoice({
  sizes,
  size,
  onSize,
  disabled,
}: {
  sizes: readonly number[]
  size: number
  onSize: (size: number) => void
  disabled: boolean
}) {
  return (
    <div
      role="group"
      aria-label="Size"
      data-size-choice=""
      className="mb-1 ml-[3.25rem] flex items-center gap-2 text-[12.5px]"
    >
      <span className="text-muted-foreground">Size</span>
      <div className="flex items-center rounded-md border p-0.5">
        {sizes.map((one) => (
          <button
            key={one}
            type="button"
            aria-pressed={one === size}
            disabled={disabled}
            onClick={() => onSize(one)}
            className={cn(
              'h-6 rounded-[5px] px-2 tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
              one === size
                ? 'bg-accent font-medium text-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {compact(one)}
          </button>
        ))}
      </div>
      <span className="text-muted-foreground">Nodes</span>
    </div>
  )
}
