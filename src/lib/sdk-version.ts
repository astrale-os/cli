/**
 * The release of the SDK whose analysis reads a Domain's code. It is read from the SDK's manifest,
 * never from the analysis (`behavior.ts`), which loads TypeScript: every start of the CLI reads it,
 * through Domain Studio's extraction digest. Domain Studio reads the CLI's dependencies through the
 * CLI (`studio-server-deps.test.ts`).
 */
import sdk from '@astrale-os/sdk/package.json' with { type: 'json' }

export const SDK_VERSION: string = sdk.version
