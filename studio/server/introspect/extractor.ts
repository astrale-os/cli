/**
 * Bun subprocess that imports only the authored Schema entry and its installed SDK.
 *
 * `extractor <schemaPath> <projectRoot>` reads one Domain's authored Schema.
 * `extractor --kernel <projectRoot>` reads the Kernel Schema the project's installed SDK
 * ships (`KernelSchema` of `@astrale-os/sdk/schema`), so Studio shows the exact Kernel
 * that project is built against.
 * `extractor --versions <requestFile>` answers one versions-island request (compatibility,
 * Publication bundles) with the project's installed SDK; see `workspace/versions/island.ts`.
 */
import { runVersionsIsland, VERSIONS_MODE } from '../workspace/versions/island'
import { reportFailure } from './island'
import { schemaAnswer } from './schema-read'

const kernelMode = process.argv[2] === '--kernel'
const schemaPath = kernelMode ? undefined : process.argv[2]
const projectRoot = process.argv[3] ?? process.cwd()

async function main(): Promise<void> {
  if (!kernelMode && !schemaPath) throw new Error('extractor: missing <schemaPath>')
  const answer = await schemaAnswer(
    schemaPath === undefined
      ? { kernel: true, projectRoot }
      : { kernel: false, schemaPath, projectRoot },
  )
  process.stdout.write(JSON.stringify(answer))
}

if (process.argv[2] === VERSIONS_MODE) runVersionsIsland(process.argv[3]).catch(reportFailure)
else main().catch(reportFailure)
