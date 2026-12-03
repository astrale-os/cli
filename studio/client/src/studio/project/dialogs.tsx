/**
 * The Project's small dialogs. None has a backend yet: each waits (`simulate`), changes nothing,
 * and says so.
 */

import { FileCode, Loader2, type LucideIcon, Shapes } from 'lucide-react'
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
import { GENERATED_SHAPES, type GeneratedShape, type Seed, simulate, SIZES } from './fixtures'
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

/** A Dataset a Domain of the Project declares in code, with `defineDataset`. */
export interface DatasetChoice {
  id: string
  label: string
  origin: string
  nodes?: number
  /** its Domain is not installed there: it has nowhere to go */
  nowhere: boolean
}

/** `4 counts · 2 ratios · 1 bias`: what a Shape states, by kind. */
const shapeTerms = (shape: GeneratedShape) =>
  [
    counted(shape.counts, 'count'),
    counted(shape.ratios, 'ratio'),
    shape.biases > 0 && counted(shape.biases, 'bias', 'biases'),
  ]
    .filter(Boolean)
    .join(' · ')

/**
 * The Dataset an instance starts from: one a Domain declares in code, or one the dataset
 * generation draws from a Shape at a chosen size. It replaces what the instance holds.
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
  const written = datasets.find((dataset) => `static:${dataset.id}` === chosen && !dataset.nowhere)
  const shape = GENERATED_SHAPES.find((one) => `dynamic:${one.id}` === chosen)
  const seed: Seed | undefined = written
    ? { kind: 'static', label: written.label, origin: written.origin, modified: false }
    : shape
      ? { kind: 'dynamic', label: shape.name, size, modified: false }
      : undefined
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
        <div role="radiogroup" aria-label="Dataset" className="-mx-2 space-y-3">
          <DatasetGroup icon={FileCode} label="Declared in code" kind="static">
            {datasets.length === 0 ? (
              <p className="px-2 py-1.5 text-[12.5px] text-muted-foreground">
                {reading ? 'Reading the Datasets…' : 'No Domain of this Project declares one.'}
              </p>
            ) : (
              datasets.map((dataset) => (
                <DatasetLine
                  key={dataset.id}
                  id={`static:${dataset.id}`}
                  chosen={chosen}
                  onChoose={setChosen}
                  disabled={dataset.nowhere}
                  glyph={<DomainGlyph origin={dataset.origin} className="h-4 w-4" />}
                  label={dataset.label}
                  trailing={
                    dataset.nowhere
                      ? `${domainName(dataset.origin)} not installed`
                      : dataset.nodes !== undefined && counted(dataset.nodes, 'Node')
                  }
                />
              ))
            )}
          </DatasetGroup>
          <DatasetGroup icon={Shapes} label="Generated" kind="dynamic">
            {GENERATED_SHAPES.map((one) => (
              <div key={one.id}>
                <DatasetLine
                  id={`dynamic:${one.id}`}
                  chosen={chosen}
                  onChoose={setChosen}
                  glyph={<Shapes className="h-4 w-4 text-muted-foreground" aria-hidden />}
                  label={one.name}
                  trailing={shapeTerms(one)}
                />
                {shape?.id === one.id && (
                  <SizeChoice size={size} onSize={setSize} disabled={busy} />
                )}
              </div>
            ))}
          </DatasetGroup>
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

function DatasetGroup({
  icon: Icon,
  label,
  kind,
  children,
}: {
  icon: LucideIcon
  label: string
  kind: 'static' | 'dynamic'
  children: ReactNode
}) {
  return (
    <section data-dataset-kind={kind} aria-label={label}>
      <h3 className="flex items-center gap-1.5 px-2 pb-1 text-[11.5px] font-medium text-muted-foreground">
        <Icon className="h-3.5 w-3.5" aria-hidden />
        {label}
      </h3>
      {children}
    </section>
  )
}

function DatasetLine({
  id,
  chosen,
  onChoose,
  disabled = false,
  glyph,
  label,
  trailing,
}: {
  id: string
  chosen: string | undefined
  onChoose: (id: string) => void
  disabled?: boolean
  glyph: ReactNode
  label: string
  trailing?: ReactNode
}) {
  return (
    <label
      data-dataset={id}
      className={cn(
        'flex items-center gap-2.5 rounded-md px-2 py-2 text-[13px]',
        disabled ? 'text-muted-foreground' : 'cursor-pointer hover:bg-accent',
      )}
    >
      <input
        type="radio"
        name="dataset"
        checked={chosen === id}
        disabled={disabled}
        onChange={() => onChoose(id)}
        className="h-4 w-4 shrink-0 accent-primary"
      />
      {glyph}
      <span className="min-w-0 truncate font-medium">{label}</span>
      <span className="ml-auto shrink-0 text-[12px] text-muted-foreground">{trailing}</span>
    </label>
  )
}

/** How large a generated Dataset is drawn, chosen once its Shape is. */
function SizeChoice({
  size,
  onSize,
  disabled,
}: {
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
        {SIZES.map((one) => (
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
