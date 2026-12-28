import type { CommandDefinition } from '../program/index'

import { InternalError } from '../errors'
import { embeddedFiles } from '../lib/embedded-assets'

/** The notices this build carries: the CLI's, Studio's, Bun's and every bundled package's. */
export function licenseNotices(): string {
  const [file] = embeddedFiles('licenses')
  if (!file) throw new InternalError('this build carries no license notices')
  return Buffer.from(file.contents, 'base64').toString('utf8')
}

export default {
  name: 'licenses',
  description: 'Print the licenses of the CLI and of the software it includes',
  action: async () => {
    // A pager closed before the end, or `| head`, is not a failure.
    process.stdout.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE') throw error
      process.exit(0)
    })
    process.stdout.write(licenseNotices())
  },
} satisfies CommandDefinition
