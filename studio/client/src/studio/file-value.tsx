/**
 * A file wherever the Studio shows one. A file type reads `File`; what it accepts (its size bound,
 * its media types) opens on hover or focus. A file held reads as itself: the glyph of what it
 * holds, its kind in bold, its size; its exact media type and digest on hover, never the Ref the
 * Kernel stores. Where its bytes can be fetched, a download stands beside it.
 */
import type { FileFacts, FileRef } from '@shared/schema/file-value'

import { Badge } from '@astrale-os/ui/badge'
import {
  Download,
  File,
  FileArchive,
  FileBraces,
  FileImage,
  FileMusic,
  FileSpreadsheet,
  FileText,
  FileVideoCamera,
  Loader2,
  type LucideIcon,
} from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { acceptedWords, mediaTypeWords, sizeWords } from '@/lib/file-words'
import { cn } from '@/lib/utils'

/** The glyph of what a file holds: structured data, a sheet, an archive, an image, sound, video, text. */
export function fileGlyphOf(mediaType: string): LucideIcon {
  const [type = '', subtype = ''] = mediaType.split(';')[0]!.trim().toLowerCase().split('/')
  const words = mediaTypeWords(mediaType)
  if (subtype === 'json' || subtype.endsWith('+json')) return FileBraces
  if (subtype === 'csv' || words === 'Excel') return FileSpreadsheet
  if (/(?:zip|gzip|tar|7z-compressed|rar-compressed)$/u.test(subtype)) return FileArchive
  if (type === 'image') return FileImage
  if (type === 'audio') return FileMusic
  if (type === 'video') return FileVideoCamera
  if (type === 'text' || subtype === 'pdf' || words === 'Word') return FileText
  return File
}

/** A file type in words (`File`): what it accepts read on intent. */
export function FileTypeWords({
  type,
  facts,
  className,
}: {
  type: string
  facts: FileFacts
  className?: string
}) {
  const { size, types } = acceptedWords(facts)
  const said = [size, types?.join(', ')].filter(Boolean).join(' · ')
  if (said === '')
    return (
      <span data-file-type="" className={cn('truncate', className)} title="Any file">
        {type}
      </span>
    )
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          data-file-type=""
          tabIndex={0}
          aria-label={`${type}: ${said}`}
          className={cn(
            'cursor-help truncate rounded-sm underline decoration-current/30 decoration-dotted underline-offset-[3px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
            className,
          )}
        >
          {type}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" className="px-2.5 py-2" data-file-accepts="">
        <div className="flex max-w-64 flex-col gap-1.5">
          {size !== undefined && <span className="font-semibold text-foreground">{size}</span>}
          {types !== undefined && (
            <span className="flex flex-wrap gap-1">
              {facts.mediaTypes!.map((mediaType, index) => (
                <Badge key={mediaType} variant="outline" title={mediaType}>
                  {types[index]}
                </Badge>
              ))}
            </span>
          )}
        </div>
      </TooltipContent>
    </Tooltip>
  )
}

/** A file's exact facts, read on hover. */
const fileTitle = (file: FileRef) =>
  `${file.mediaType} · ${file.size.toLocaleString()} bytes\n${file.digest}`

/** A file held: its glyph, its kind in bold, its size; a download where its bytes can be read. */
export function FileValue({
  file,
  download,
  className,
}: {
  file: FileRef
  /** fetch its bytes and save them; none where they cannot be read */
  download?: () => Promise<void>
  className?: string
}) {
  const Glyph = fileGlyphOf(file.mediaType)
  return (
    <span
      data-file-value={file.mediaType}
      className={cn('inline-flex min-w-0 max-w-full items-center gap-1.5', className)}
    >
      <span className="inline-flex min-w-0 items-center gap-1.5" title={fileTitle(file)}>
        <Glyph aria-hidden className="size-3.5 flex-none text-muted-foreground" />
        <span className="truncate font-semibold text-foreground">
          {mediaTypeWords(file.mediaType)}
        </span>
        <span className="flex-none text-muted-foreground tabular-nums">{sizeWords(file.size)}</span>
      </span>
      {download && <DownloadButton download={download} />}
    </span>
  )
}

function DownloadButton({ download }: { download: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const Mark = busy ? Loader2 : Download
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label="Download"
          data-file-download=""
          disabled={busy}
          onClick={(event) => {
            event.stopPropagation()
            setBusy(true)
            download()
              .catch((error: unknown) =>
                toast.error(
                  `Couldn’t download the file — ${error instanceof Error ? error.message : String(error)}`,
                ),
              )
              .finally(() => setBusy(false))
          }}
          className="inline-flex size-6 flex-none items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none"
        >
          <Mark aria-hidden className={cn('size-3.5', busy && 'animate-spin')} />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom">Download</TooltipContent>
    </Tooltip>
  )
}
