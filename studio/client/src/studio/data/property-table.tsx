/**
 * Values as a small table: the name, then the value; a nested value's parts indented under it. A
 * Node's in Data and Live, a constant's in the Schema.
 */

import type { FileRef } from '@shared/schema/file-value'

import type { PropertyLine } from './model'

import { FileValue } from '../file-value'
import { Empty } from '../inspector/parts'

/** How many characters of a property's value the table shows; the whole value is its title. */
const VALUE_SHOWN = 160

/**
 * A drawing a property holds (`<svg …>`), as an image address: an SVG shown as an image runs no
 * script, so it is encoded, never sanitized.
 */
function drawingOf(value: string): string | undefined {
  if (!/^\s*<svg[\s>]/iu.test(value)) return undefined
  const source = value.trim()
  const rooted = /^<svg\b[^>]*\bxmlns\s*=/iu.test(source)
    ? source
    : source.replace(/^<svg\b/iu, '<svg xmlns="http://www.w3.org/2000/svg"')
  return `data:image/svg+xml;utf8,${encodeURIComponent(rooted)}`
}

/** A value that is a file. */
export type FileLine = PropertyLine & { readonly file: FileRef }

function FileCell({
  line,
  file,
  saveFile,
}: {
  line: PropertyLine
  file: FileRef
  saveFile: ((line: FileLine) => Promise<void>) | undefined
}) {
  return (
    <FileValue file={file} {...(saveFile ? { download: () => saveFile({ ...line, file }) } : {})} />
  )
}

/** Properties as a small table: the name, then the value; a nested value's parts indented under it. */
export function PropertyTable({
  lines,
  saveFile,
}: {
  lines: readonly PropertyLine[]
  saveFile?: (line: FileLine) => Promise<void>
}) {
  if (lines.length === 0) return <Empty>No property is set.</Empty>
  return (
    <table data-data-properties="" className="w-full table-fixed border-collapse text-body">
      <tbody>
        {lines.map((line) => (
          <tr key={line.key} className="border-b border-border/60 last:border-0 align-top">
            <th
              scope="row"
              title={line.key}
              className="w-[38%] truncate py-1.5 pr-3 text-left font-normal text-muted-foreground"
              style={{ paddingLeft: `${line.depth * 0.75}rem` }}
            >
              {line.label}
            </th>
            {line.file ? (
              <td className="py-1.5">
                <FileCell line={line} file={line.file} saveFile={saveFile} />
              </td>
            ) : drawingOf(line.value) ? (
              <td className="py-1.5">
                <img src={drawingOf(line.value)} alt="" className="h-6 w-6 object-contain" />
              </td>
            ) : (
              <td
                title={line.value.length > VALUE_SHOWN ? line.value : undefined}
                className="break-words py-1.5 font-mono text-label text-foreground/90"
              >
                {line.value.length > VALUE_SHOWN
                  ? `${line.value.slice(0, VALUE_SHOWN)}…`
                  : line.value}
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
