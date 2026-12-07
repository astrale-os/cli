/**
 * A Domain's behavior, in the SDK's terms:
 * - the reading of a Domain's code into behavior data (`analysis`);
 * - the behavior data's format and the reader of a served set (`behavior`);
 * - the extension set a deployment or an installed Domain serves it in (`extension`);
 * - the Schema the behavior data is keyed by (`schema`).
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
  Span,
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
