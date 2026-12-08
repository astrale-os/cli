/**
 * `@astrale-os/studio/project`: the Domains a launch target opens, their dependencies' state, and
 * Studio's install of them. The CLI loads it only once a Project is opened.
 */
export { recordInstallFailure, dependencyState } from '../server/domain/dependencies'
export { INSTALL_TIMEOUT_MS, installStillDiffers, runInstall } from '../server/domain/install'
export { resolveTarget } from '../server/workspace/scan'
