/**
 * A Domain's code, opened where the inspector names something written in it: a handler, a
 * mutation, a query. The page shows no path; a "See the code" button opens one modal, read-only,
 * on the file, scrolled to the place and marking it. File paths show only there.
 *
 * On the file, each call the behavior data places there colours the one word it is written with
 * (`query`, `mutate`, `integrations`, `kernel`, `error`) in its kind's hue, and wears an icon in
 * the margin. Hovering the word says what the call is, and whose rights a read, a write or a
 * Kernel call acts with; a click opens it. The rest of the call keeps the code's own colours.
 * Only what the behavior data places is marked, never a name.
 *
 * Only Build reads the code: the Studio serves a code file of the Domain's own folder. Live and a
 * published Domain carry none, and then no button is shown.
 */
import type { SourceSpan } from '@shared/contracts/schema'
import type { LucideIcon } from 'lucide-react'

import { useQuery } from '@tanstack/react-query'
import { CircleAlert, Code2, Cpu, TextSearch, X } from 'lucide-react'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { api, ApiError, qk } from '@/lib/api'
import { highlight, type Token } from '@/lib/highlight'
import { cn } from '@/lib/utils'

import { CALL_GLYPH, GLYPHS } from '../canvas/glyphs'
import { definitionName } from './calls'
import {
  type CodeMark,
  type CodeMarkKind,
  hoverOf,
  lineMark,
  linePieces,
  withKeywords,
} from './code-marks'
import './code.css'

/** A place in the Domain's code: a file relative to the Domain, and the lines to mark. */
interface CodePlace {
  readonly file: string
  readonly line?: number
  /** the last line to mark, when more than one */
  readonly endLine?: number
  /** what is written there, as the page names it */
  readonly title?: string
}

interface CodeContextValue {
  /** the Domain's short name, which plain names drop */
  readonly domain?: string
  /** opens the code at a place; absent where the code cannot be read */
  readonly open?: (place: CodePlace) => void
}

/** Each kind of call the modal marks, by the glyph the Calls list gives it. */
const SITE_GLYPHS: Readonly<Record<CodeMarkKind, LucideIcon>> = {
  query: TextSearch,
  mutation: GLYPHS.mutation,
  integration: GLYPHS.integration,
  kernel: Cpu,
  error: CircleAlert,
  call: CALL_GLYPH,
}

const NO_MARKS: ReadonlyMap<string, readonly CodeMark[]> = new Map()
const NONE: readonly CodeMark[] = []

const CodeContext = createContext<CodeContextValue>({})

/** The inspector's code: the modal, and whether its Domain's code can be read here. */
export function CodeProvider({
  domainId,
  domain,
  readable,
  marks = NO_MARKS,
  go,
  children,
}: {
  domainId: string
  domain?: string
  /** Build, with the Domain's code at hand */
  readable: boolean
  /** the calls to mark, by file */
  marks?: ReadonlyMap<string, readonly CodeMark[]>
  /** opens what a marked call names */
  go?: (target: string) => void
  children: ReactNode
}) {
  const [place, setPlace] = useState<CodePlace>()
  const visit = useMemo(
    () =>
      go &&
      ((target: string) => {
        setPlace(undefined)
        go(target)
      }),
    [go],
  )
  const value = useMemo<CodeContextValue>(
    () => ({
      ...(domain === undefined ? {} : { domain }),
      ...(readable ? { open: setPlace } : {}),
    }),
    [domain, readable],
  )
  return (
    <CodeContext.Provider value={value}>
      {children}
      {place !== undefined && (
        <CodeDialog
          domainId={domainId}
          place={place}
          marks={marks.get(place.file) ?? NONE}
          {...(visit === undefined ? {} : { visit })}
          onClose={() => setPlace(undefined)}
        />
      )}
    </CodeContext.Provider>
  )
}

/** The place of a source span, named as the page names what is written there. */
export const codePlaceOf = (span: SourceSpan, title?: string): CodePlace => ({
  file: span.file,
  line: span.startLine,
  endLine: span.endLine,
  ...(title === undefined ? {} : { title }),
})

/** Opens the code at a place, where the code can be read. */
export const useCodeOpener = () => useContext(CodeContext).open

/** A Query's or a Mutation's id as the page names it: without its Domain, `·` between its parts. */
export function usePlainName(): (id: string) => string {
  const { domain } = useContext(CodeContext)
  return useCallback((id: string) => definitionName(id, domain), [domain])
}

const BUTTON =
  'inline-flex cursor-pointer items-center gap-1.5 rounded-md border bg-card px-2 py-0.5 font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40'

/**
 * "See the code", where the code can be read; nothing otherwise. `small` is the icon alone; `label`
 * says more on hover.
 */
export function CodeButton({
  place,
  small = false,
  label = 'See the code',
  className,
}: {
  place: CodePlace
  small?: boolean
  label?: string
  className?: string
}) {
  const open = useCodeOpener()
  if (open === undefined) return null
  return (
    <button
      type="button"
      data-code-open={codeKey(place)}
      title={label}
      aria-label={small ? label : undefined}
      onClick={(event) => {
        event.stopPropagation()
        open(place)
      }}
      className={cn(
        small
          ? 'relative inline-grid size-5 shrink-0 cursor-pointer place-items-center rounded-sm align-middle text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40'
          : BUTTON,
        className,
      )}
    >
      <Code2 aria-hidden className={small ? 'size-3.5' : 'size-3.5 text-muted-foreground'} />
      {!small && 'See the code'}
    </button>
  )
}

/**
 * A name that opens its code: a mutation's or a query's, in plain words. Where the code cannot be
 * read, the name alone.
 */
export function CodeName({ place, children }: { place: CodePlace; children: ReactNode }) {
  const open = useCodeOpener()
  if (open === undefined) return <span className="font-medium">{children}</span>
  return (
    <button
      type="button"
      data-code-open={codeKey(place)}
      title="See the code"
      onClick={(event) => {
        event.stopPropagation()
        open(place)
      }}
      className="relative inline cursor-pointer rounded-sm text-left font-medium underline decoration-foreground/20 underline-offset-[3px] transition-colors [overflow-wrap:anywhere] hover:decoration-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
    >
      {children}
    </button>
  )
}

const codeKey = (place: CodePlace) =>
  place.line === undefined ? place.file : `${place.file}:${place.line}`

function CodeDialog({
  domainId,
  place,
  marks,
  visit,
  onClose,
}: {
  domainId: string
  place: CodePlace
  marks: readonly CodeMark[]
  visit?: (target: string) => void
  onClose: () => void
}) {
  const code = useQuery({
    queryKey: qk.code(domainId, place.file),
    queryFn: () => api.code(domainId, place.file),
    // the file may have changed since it was last opened
    staleTime: 0,
    retry: false,
  })
  const lines = useMemo(() => (code.data ? highlight(code.data.text) : undefined), [code.data])
  // each call's keyword, found in the text as the lines draw it
  const placed = useMemo(
    () =>
      lines === undefined
        ? NONE
        : withKeywords(
            lines.map((tokens) => tokens.map((token) => token.text).join('')),
            marks,
          ),
    [lines, marks],
  )
  const first = place.line
  const last = first === undefined ? undefined : Math.max(first, place.endLine ?? first)
  const marked = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    marked.current?.scrollIntoView({ block: 'center' })
  }, [lines])
  const digits = String(lines?.length ?? 1).length
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        data-code-dialog={codeKey(place)}
        hideClose
        onOpenAutoFocus={(event) => event.preventDefault()}
        className="flex max-h-[88vh] w-[min(94vw,880px)] max-w-none flex-col gap-0 overflow-hidden p-0"
      >
        <header className="flex items-center gap-2.5 border-b px-4 py-3">
          <Code2 aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-title [overflow-wrap:anywhere]">
              {place.title ?? place.file.split('/').at(-1)}
            </DialogTitle>
            <DialogDescription
              data-code-path=""
              className="font-mono text-label text-muted-foreground [overflow-wrap:anywhere]"
            >
              {codeKey(place)}
            </DialogDescription>
          </div>
          <DialogClose
            aria-label="Close"
            className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md border text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <X className="size-4" aria-hidden />
          </DialogClose>
        </header>
        <div className="code-view min-h-0 flex-1 overflow-auto py-3">
          {lines === undefined ? (
            code.isError ? (
              <p className="px-4 text-body text-muted-foreground">
                {code.error instanceof ApiError && code.error.status === 404
                  ? 'This file is no longer there.'
                  : 'The code could not be read.'}
              </p>
            ) : (
              <div className="space-y-2 px-4" aria-busy="true">
                {[70, 55, 80, 40, 65].map((width) => (
                  <Skeleton key={width} className="block h-3.5" style={{ width: `${width}%` }} />
                ))}
              </div>
            )
          ) : (
            <pre className="min-w-max font-mono text-body leading-5" data-code-lines="">
              {lines.map((tokens, index) => {
                const number = index + 1
                const mark = first !== undefined && number >= first && number <= last!
                return (
                  <div
                    key={number}
                    ref={number === first ? marked : undefined}
                    data-code-line={number}
                    data-code-mark={mark ? '' : undefined}
                    className={cn('code-line flex pr-4', mark && 'code-line-mark')}
                  >
                    <span
                      aria-hidden
                      className="code-gutter shrink-0 select-none pl-4 pr-4 text-right"
                      style={{ width: `${digits + 4}ch` }}
                    >
                      {number}
                    </span>
                    {placed.length > 0 && <SiteIcon mark={lineMark(number, placed)} />}
                    <code className="whitespace-pre">
                      {tokens.length === 0 ? (
                        ' '
                      ) : placed.length === 0 ? (
                        <Tokens tokens={tokens} />
                      ) : (
                        linePieces(tokens, number, placed).map((piece, at) =>
                          piece.mark === undefined ? (
                            <Tokens key={at} tokens={piece.tokens} />
                          ) : (
                            <Site key={at} mark={piece.mark} visit={visit}>
                              <Tokens tokens={piece.tokens} />
                            </Site>
                          ),
                        )
                      )}
                    </code>
                  </div>
                )
              })}
            </pre>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Tokens({ tokens }: { tokens: readonly Token[] }) {
  return tokens.map((token, at) =>
    token.kind === 'plain' ? (
      token.text
    ) : (
      <span key={at} className={`tok-${token.kind}`}>
        {token.text}
      </span>
    ),
  )
}

/**
 * A marked call's keyword, in its kind's hue: what the call is and whose rights it acts with on
 * hover, and a click that opens it.
 */
function Site({
  mark,
  visit,
  children,
}: {
  mark: CodeMark
  visit: ((target: string) => void) | undefined
  children: ReactNode
}) {
  const { target } = mark
  const said = {
    'data-code-site': mark.kind,
    ...(mark.as === undefined ? {} : { 'data-code-as': mark.as }),
    title: hoverOf(mark),
  }
  if (target === undefined || visit === undefined)
    return (
      <span className="code-site" {...said}>
        {children}
      </span>
    )
  return (
    <button
      type="button"
      className="code-site code-site-open"
      {...said}
      data-code-target={target}
      onClick={() => visit(target)}
    >
      {children}
    </button>
  )
}

/** The margin's icon: the first call that starts on the line, in its kind's hue. */
function SiteIcon({ mark }: { mark: CodeMark | undefined }) {
  const Glyph = mark && SITE_GLYPHS[mark.kind]
  return (
    <span
      className="code-site-icon inline-flex w-[2.5ch] shrink-0 select-none items-center justify-center"
      {...(mark === undefined
        ? { 'aria-hidden': true }
        : { 'data-code-site': mark.kind, title: hoverOf(mark) })}
    >
      {Glyph && <Glyph aria-hidden className="size-[0.95em]" />}
    </span>
  )
}
