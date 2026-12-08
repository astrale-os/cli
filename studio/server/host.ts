/**
 * The host this server runs in: the CLI that started it hands it to `runStudioServer`, and every
 * in-process read of the CLI goes through `studioHost()`.
 */

import { STUDIO_HOST_VERSION, type StudioHost } from '../host'

let installed: StudioHost | undefined

/** Thrown by `studioHost()` when nothing installed a host: a launch past `runStudioServer`, or a test. */
export class StudioHostMissing extends Error {
  override name = 'StudioHostMissing'

  constructor() {
    super('No Studio host: the CLI hands one to runStudioServer, and a test installs its own.')
  }
}

/** The host this server runs in. */
export function studioHost(): StudioHost {
  if (installed === undefined) throw new StudioHostMissing()
  return installed
}

/**
 * Why this Studio cannot run in `host`, if it cannot: a host of another version, which pairs a CLI
 * and a Studio of two releases. Only a dev link pairs them so.
 */
export function hostProblem(host: StudioHost): string | undefined {
  const version: number = host.version
  if (version === STUDIO_HOST_VERSION) return undefined
  return `This Studio takes a CLI host of version ${STUDIO_HOST_VERSION}; the CLI gave version ${version}.`
}

/** Serve `host` from now on. */
export function installStudioHost(host: StudioHost): void {
  installed = host
}
