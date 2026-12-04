/**
 * Contract 1 of `astrale studio --embedded` took the launch token in `ASTRALE_STUDIO_TOKEN`;
 * contract 2 refuses it there (studio/shared/contracts/launch.ts). The variable is removed from
 * this process's environment as the CLI starts, before it starts any process (the telemetry
 * analyzer is spawned with a copy of the environment), and the launch refuses it later by what was
 * found.
 */
import { STUDIO_TOKEN_ENV } from '../../studio/shared/contracts/launch'

let found = false

/** Remove the token's variable from `env`; answers whether this process was ever started with it. */
export function scrubLaunchTokenEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env[STUDIO_TOKEN_ENV] !== undefined) {
    found = true
    delete env[STUDIO_TOKEN_ENV]
  }
  return found
}
