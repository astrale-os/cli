/**
 * The bytes of a file a Node holds, fetched as Live's reader and saved, never shown. The server
 * serves them as an opaque attachment (`/api/live/file`); here they become a download of the
 * page's own, under the name the file is saved as, and the address goes once it is handed over.
 */
import type { LiveFileRequest } from '@shared/contracts/live'
import type { FileRef } from '@shared/schema/file-value'

import { fileNameOf } from '@/lib/file-words'

/** How long a saved file's address outlives the click that saves it. */
const REVOKE_MS = 30_000

/** Fetch the file `request` names and save it as `name`, with its media type's extension. */
export async function downloadLiveFile(
  request: LiveFileRequest,
  file: FileRef,
  name: string,
): Promise<void> {
  const response = await fetch('/api/live/file', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
  })
  if (!response.ok) {
    const said = (await response.json().catch(() => undefined)) as { error?: string } | undefined
    throw new Error(said?.error ?? response.statusText)
  }
  // an opaque type: the address saves the bytes, and opened would show nothing of them
  const bytes = await response.blob()
  if (bytes.size !== file.size)
    throw new Error('The bytes received are not the file the Node holds. Try again.')
  const address = URL.createObjectURL(bytes)
  try {
    const link = document.createElement('a')
    link.href = address
    link.download = fileNameOf(name, file.mediaType)
    link.rel = 'noopener'
    link.click()
  } finally {
    // the save reads the address after the click returns: it goes once the save surely began
    setTimeout(() => URL.revokeObjectURL(address), REVOKE_MS)
  }
}
