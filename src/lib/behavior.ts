/**
 * A Domain's behavior, in the SDK's terms:
 * - the reading of a Domain's code into behavior facts (`analysis`);
 * - the facts' format and the reader of a served set (`behavior`);
 * - the extension set a deployment or an installed Domain serves them in (`extension`);
 * - the Schema the facts are keyed by (`schema`).
 * Domain Studio reads the CLI's dependencies through the CLI (`studio-server-deps.test.ts`).
 */
import sdk from '@astrale-os/sdk/package.json' with { type: 'json' }

export { analyseBehavior } from '@astrale-os/sdk/analysis'
export { readBehavior } from '@astrale-os/sdk/behavior'
export type {
  Behavior,
  CallableBehavior,
  Condition,
  DefinitionBehavior,
  Effect,
  Gap,
  InputField,
  InputUse,
  IntegrationBehavior,
  IntegrationProvider,
  Location,
  Precondition,
  PreconditionKind,
} from '@astrale-os/sdk/behavior'
export {
  ExtensionReadError,
  readDeploymentExtensions,
  readInstalledExtensions,
} from '@astrale-os/sdk/extension'
export type { ExtensionSet } from '@astrale-os/sdk/extension'
export { bundle, schema } from '@astrale-os/sdk/schema'

/** The SDK release whose analysis reads a Domain's code. */
export const SDK_VERSION: string = sdk.version
