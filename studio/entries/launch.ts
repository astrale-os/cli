/**
 * `@astrale-os/studio/launch`: the launch contract as the CLI keeps its half of it, in
 * `astrale studio` and `astrale view`. What a launch opens, how the server is told and reports, the
 * events and exit statuses an app reads, and the processes a launch puts down.
 */
export {
  launchProofText,
  SESSION_ROUTES,
  serverReportOf,
  STUDIO_BOOTSTRAP_HEADER,
  STUDIO_CHALLENGE_HEADER,
  STUDIO_CONTRACT,
  STUDIO_EVENT_MAX_BYTES,
  STUDIO_EXIT,
  STUDIO_FOLDER_MAX_LENGTH,
  STUDIO_LAUNCH_BUDGET,
  STUDIO_LAUNCH_ENV,
  STUDIO_LAUNCH_PATTERN,
  STUDIO_SESSION_HEADER,
  STUDIO_SESSION_META,
  STUDIO_STOP_MS,
  STUDIO_TOKEN_MAX_LENGTH,
  STUDIO_TOKEN_MIN_LENGTH,
  STUDIO_TOKEN_PATTERN,
  STUDIO_TOKEN_WAIT_MS,
  STUDIO_VIEW_PORTS,
  studioShownOf,
  type LaunchProof,
  type LaunchState,
  type ServerGrant,
  type ServerReport,
  type StudioLaunchEvent,
  type StudioReady,
  type StudioShown,
  type StudioWork,
  type StudioWorkspace,
} from '../shared/contracts/launch'
export { studioLinkPath } from '../shared/contracts/address'
export { STUDIO_CLI_DESCRIPTOR_ENV } from '../server/cli'
export { putDownGroups } from '../server/groups'
export {
  eitherLink,
  noParent,
  parentPidLink,
  stdinLink,
  type ParentLink,
} from '../server/launch/parent'
