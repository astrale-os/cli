/**
 * `@astrale-os/studio/dependencies`: what Studio says of a Domain's dependencies, so `astrale
 * studio` says the same in a terminal. Words only: the reading and installing are
 * `@astrale-os/studio/project`'s.
 */
export {
  commandLine,
  NEEDS_INSTALL_WORDS,
  needsInstall,
  type DependencyState,
  type InstallCommand,
} from '../shared/contracts/dependencies'
