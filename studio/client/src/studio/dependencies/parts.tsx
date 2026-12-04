/** The parts every dependency surface shares: the command, an install's output, its details. */
import type { InstallCommand } from '@shared/contracts/dependencies'
import type { ReactNode } from 'react'

import { commandLine } from '@shared/contracts/dependencies'
import { Copy, Loader2 } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { useInstall } from '@/lib/installs'
import { cn } from '@/lib/utils'

/** The command to run by hand, to copy. */
export function CommandLine({ command }: { command: InstallCommand }) {
  const line = commandLine(command)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(line)
      toast.success('Command copied')
    } catch {
      toast.error('Copy failed — select the command and copy it manually')
    }
  }
  return (
    <div
      data-dependency-command
      className="flex items-start gap-1 rounded-md border bg-muted/40 py-1 pl-2.5 pr-1"
    >
      <code className="min-w-0 flex-1 [overflow-wrap:anywhere] py-1 font-mono text-[12px] leading-relaxed">
        {line}
      </code>
      <Button
        variant="ghost"
        size="xs"
        className="shrink-0 px-1.5"
        aria-label="Copy the command"
        title="Copy the command"
        onClick={() => void copy()}
      >
        <Copy />
      </Button>
    </div>
  )
}

/** The last lines an install wrote, the newest in view. */
export function InstallOutput({
  lines,
  className,
}: {
  lines: readonly string[]
  className?: string
}) {
  const box = useRef<HTMLPreElement>(null)
  useEffect(() => {
    const element = box.current
    if (element) element.scrollTop = element.scrollHeight
  }, [lines])
  if (lines.length === 0) return null
  return (
    <pre
      ref={box}
      role="log"
      aria-label="Install output"
      data-install-output
      className={cn(
        'max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-2.5 font-mono text-[11.5px] leading-relaxed text-muted-foreground',
        className,
      )}
    >
      {lines.join('\n')}
    </pre>
  )
}

/** Raw text, folded: what a reader copies into an issue, not what they read first. */
export function DetailsFold({
  label = 'Details',
  children,
}: {
  label?: string
  children: ReactNode
}) {
  return (
    <details data-dependency-details className="group text-[12.5px]">
      <summary className="cursor-pointer select-none text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
        {label}
      </summary>
      <div className="mt-2">{children}</div>
    </details>
  )
}

/**
 * What an install of Domains no lockfile pins does besides, said beside its button: it writes
 * the lockfile (`where`, the folder it lands in, when there is room to say it).
 */
export function WritesLockfile({ where, className }: { where?: string; className?: string }) {
  return (
    <span
      data-writes-lockfile
      className={cn('min-w-0 text-[12px] text-muted-foreground', className)}
    >
      Writes <code className="font-mono">pnpm-lock.yaml</code>
      {where && (
        <>
          {' '}
          in{' '}
          <code className="font-mono" title={where}>
            {folderTail(where)}
          </code>
        </>
      )}
    </span>
  )
}

/** The last two folders of `path`, enough to tell a Domain's own install from its Project's. */
export function folderTail(path: string): string {
  const parts = path.split(/[/\\]/u).filter(Boolean)
  return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : path
}

/**
 * Installs the dependencies of `domainIds`; while it runs, says so in place. `writeLockfile`:
 * those no lockfile pins are installed too, writing it (the reader's click is the ask).
 */
export function InstallButton({
  domainIds,
  running,
  writeLockfile = false,
  label = 'Install dependencies',
  size = 'sm',
  variant = 'default',
  className,
}: {
  domainIds: readonly string[] | undefined
  running: boolean
  writeLockfile?: boolean
  label?: string
  size?: 'sm' | 'xs'
  variant?: 'default' | 'outline'
  className?: string
}) {
  const install = useInstall()
  const busy = running || install.isPending
  return (
    <Button
      size={size}
      variant={variant}
      className={className}
      disabled={busy}
      data-action="install-dependencies"
      onClick={() => install.mutate({ domainIds, writeLockfile })}
    >
      {busy && <Loader2 className="animate-spin" />}
      {busy ? 'Installing…' : label}
    </Button>
  )
}
